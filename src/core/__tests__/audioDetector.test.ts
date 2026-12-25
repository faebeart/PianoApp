import { describe, expect, it } from 'vitest';
import {
  analyzeSpectrumForPiano,
  decayWaitBaseline,
  evaluateExpectedNotes,
} from '../audioDetector';
import { midiToFreq } from '../music';

function makeSyntheticSpectrum(
  notes: Array<{ midi: number; harmonicAmpsDb: number[]; detuneCents?: number }>,
  sampleRate = 48000,
  fftSize = 8192,
  noiseFloorDb = -88
): Float32Array {
  const bins = fftSize / 2;
  const spec = new Float32Array(bins);
  spec.fill(noiseFloorDb);

  const binHz = sampleRate / fftSize;

  for (const note of notes) {
    const detuneFactor = Math.pow(2, (note.detuneCents ?? 0) / 1200);
    const f0 = midiToFreq(note.midi) * detuneFactor;
    note.harmonicAmpsDb.forEach((ampDb, idx) => {
      const h = idx + 1;
      const fh = f0 * h;
      const centerBin = Math.round(fh / binHz);
      if (centerBin <= 1 || centerBin >= bins - 1) return;
      spec[centerBin] = Math.max(spec[centerBin], ampDb);
      spec[centerBin - 1] = Math.max(spec[centerBin - 1], ampDb - 6);
      spec[centerBin + 1] = Math.max(spec[centerBin + 1], ampDb - 6);
    });
  }

  return spec;
}

describe('acoustic piano audioDetector', () => {
  it('scores a detuned (-25 cents) mid-range note with weak upper harmonics strongly above 9 dB', () => {
    // Only strong fundamental (-52 dB) + weak 2nd harmonic (-78 dB), no 3rd/4th
    const spec = makeSyntheticSpectrum([
      { midi: 64, harmonicAmpsDb: [-52, -78], detuneCents: -25 },
    ]);
    const scores = analyzeSpectrumForPiano(spec, 48000, 8192, null);

    expect(scores[64]).toBeGreaterThan(20);
    expect(scores[64]).toBeGreaterThan(9);
    expect(scores[62]).toBeLessThan(6);
  });

  it('scores bass G2 (43) above 15 dB even with completely attenuated fundamental (Android mic)', () => {
    // Fundamental attenuated to noise floor (-88 dB), strong 2nd & 3rd harmonics
    const spec = makeSyntheticSpectrum([{ midi: 43, harmonicAmpsDb: [-88, -54, -58, -72] }]);
    const scores = analyzeSpectrumForPiano(spec, 48000, 8192, null);

    expect(scores[43]).toBeGreaterThan(15);
    expect(scores[43]).toBeGreaterThan(scores[45] + 10);
  });

  it('detects a 3-note chord (C4 + E4 + G4) with latching and rejects flat un-restruck tones', () => {
    const chordSpec = makeSyntheticSpectrum([
      { midi: 60, harmonicAmpsDb: [-50, -56, -64, -72] },
      { midi: 64, harmonicAmpsDb: [-50, -56, -64, -72] },
      { midi: 67, harmonicAmpsDb: [-50, -56, -64, -72] },
    ]);
    const scores = analyzeSpectrumForPiano(chordSpec, 48000, 8192, null);

    expect(scores[60]).toBeGreaterThan(18);
    expect(scores[64]).toBeGreaterThan(18);
    expect(scores[67]).toBeGreaterThan(18);
    expect(scores[62]).toBeLessThan(8);

    // Partial roll: first strike C4+E4 for 2 frames -> latched
    const partialSpec = makeSyntheticSpectrum([
      { midi: 60, harmonicAmpsDb: [-50, -56, -64, -72] },
      { midi: 64, harmonicAmpsDb: [-50, -56, -64, -72] },
    ]);
    const partialScores = analyzeSpectrumForPiano(partialSpec, 48000, 8192, null);
    const hits = new Map<number, number>();
    const baseline = new Float32Array(128).fill(0);

    const f1 = evaluateExpectedNotes(partialScores, baseline, [60, 64, 67], new Set(), {
      sensitivityDb: 9,
      toleranceMode: 'balanced',
      consecutiveHits: hits,
      requiredFrames: 2,
    });
    expect(f1.allMatched).toBe(false);
    expect(f1.newlyMatched.size).toBe(0);

    const f2 = evaluateExpectedNotes(partialScores, baseline, [60, 64, 67], f1.newlyMatched, {
      sensitivityDb: 9,
      toleranceMode: 'balanced',
      consecutiveHits: hits,
      requiredFrames: 2,
    });
    expect(f2.newlyMatched.has(60)).toBe(true);
    expect(f2.newlyMatched.has(64)).toBe(true);
    expect(f2.allMatched).toBe(false);

    // Finish roll with G4
    const gSpec = makeSyntheticSpectrum([{ midi: 67, harmonicAmpsDb: [-50, -56, -64, -72] }]);
    const gScores = analyzeSpectrumForPiano(gSpec, 48000, 8192, null);
    evaluateExpectedNotes(gScores, baseline, [60, 64, 67], f2.newlyMatched, {
      sensitivityDb: 9,
      toleranceMode: 'balanced',
      consecutiveHits: hits,
      requiredFrames: 2,
    });
    const f4 = evaluateExpectedNotes(gScores, baseline, [60, 64, 67], f2.newlyMatched, {
      sensitivityDb: 9,
      toleranceMode: 'balanced',
      consecutiveHits: hits,
      requiredFrames: 2,
    });
    expect(f4.allMatched).toBe(true);

    // Immediately at pause start, flat un-restruck sustained tone must NOT re-trigger
    const staleBaseline = gScores.slice();
    const staleHits = new Map<number, number>();
    evaluateExpectedNotes(gScores, staleBaseline, [67], new Set(), {
      sensitivityDb: 9,
      toleranceMode: 'balanced',
      consecutiveHits: staleHits,
      requiredFrames: 2,
    });
    const staleResult = evaluateExpectedNotes(gScores, staleBaseline, [67], new Set(), {
      sensitivityDb: 9,
      toleranceMode: 'balanced',
      consecutiveHits: staleHits,
      requiredFrames: 2,
    });
    expect(staleResult.allMatched).toBe(false);
  });

  it('decays baseline so a re-struck repeated note unlocks cleanly without deadlocking', () => {
    const gSpec = makeSyntheticSpectrum([{ midi: 67, harmonicAmpsDb: [-52, -60, -70] }]);
    const gScores = analyzeSpectrumForPiano(gSpec, 48000, 8192, null);
    const quietScores = new Float32Array(128).fill(0);
    const baseline = gScores.slice();

    // Note briefly decays down toward silence -> baseline drops immediately
    decayWaitBaseline(baseline, quietScores, 0.1);
    expect(baseline[67]).toBeLessThan(2);

    // User re-strikes G4 -> matches cleanly!
    const hits = new Map<number, number>();
    evaluateExpectedNotes(gScores, baseline, [67], new Set(), {
      sensitivityDb: 9,
      toleranceMode: 'balanced',
      consecutiveHits: hits,
      requiredFrames: 2,
    });
    const matched = evaluateExpectedNotes(gScores, baseline, [67], new Set(), {
      sensitivityDb: 9,
      toleranceMode: 'balanced',
      consecutiveHits: hits,
      requiredFrames: 2,
    });
    expect(matched.allMatched).toBe(true);
  });

  it('matches G3 (55) when expecting G2 (43) if octaveFlexible is enabled', () => {
    const g3Spec = makeSyntheticSpectrum([{ midi: 55, harmonicAmpsDb: [-52, -58, -68] }]);
    const scores = analyzeSpectrumForPiano(g3Spec, 48000, 8192, null);
    const baseline = new Float32Array(128).fill(0);

    const strictHits = new Map<number, number>();
    evaluateExpectedNotes(scores, baseline, [43], new Set(), {
      sensitivityDb: 9,
      toleranceMode: 'balanced',
      octaveFlexible: false,
      consecutiveHits: strictHits,
      requiredFrames: 2,
    });
    const strictRes = evaluateExpectedNotes(scores, baseline, [43], new Set(), {
      sensitivityDb: 9,
      toleranceMode: 'balanced',
      octaveFlexible: false,
      consecutiveHits: strictHits,
      requiredFrames: 2,
    });
    expect(strictRes.allMatched).toBe(false);

    const flexHits = new Map<number, number>();
    evaluateExpectedNotes(scores, baseline, [43], new Set(), {
      sensitivityDb: 9,
      toleranceMode: 'balanced',
      octaveFlexible: true,
      consecutiveHits: flexHits,
      requiredFrames: 2,
    });
    const flexRes = evaluateExpectedNotes(scores, baseline, [43], new Set(), {
      sensitivityDb: 9,
      toleranceMode: 'balanced',
      octaveFlexible: true,
      consecutiveHits: flexHits,
      requiredFrames: 2,
    });
    expect(flexRes.allMatched).toBe(true);
  });
});
