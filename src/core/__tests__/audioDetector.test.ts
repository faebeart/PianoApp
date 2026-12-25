import { describe, expect, it } from 'vitest';
import { analyzeSpectrumForPiano, evaluateExpectedNotes } from '../audioDetector';
import { midiToFreq } from '../music';

function makeSyntheticSpectrum(
  notes: Array<{ midi: number; harmonicAmpsDb: number[] }>,
  sampleRate = 48000,
  fftSize = 8192,
  noiseFloorDb = -88
): Float32Array {
  const bins = fftSize / 2;
  const spec = new Float32Array(bins);
  spec.fill(noiseFloorDb);

  const binHz = sampleRate / fftSize;

  for (const note of notes) {
    const f0 = midiToFreq(note.midi);
    note.harmonicAmpsDb.forEach((ampDb, idx) => {
      const h = idx + 1;
      const fh = f0 * h;
      const centerBin = Math.round(fh / binHz);
      if (centerBin <= 1 || centerBin >= bins - 1) return;
      // Add slight window leakage across adjacent bin
      spec[centerBin] = Math.max(spec[centerBin], ampDb);
      spec[centerBin - 1] = Math.max(spec[centerBin - 1], ampDb - 6);
      spec[centerBin + 1] = Math.max(spec[centerBin + 1], ampDb - 6);
    });
  }

  return spec;
}

describe('acoustic piano audioDetector', () => {
  it('scores a low bass note C2 strongly even with weak fundamental', () => {
    // Realistic acoustic bass: weak fundamental (-72 dB), strong 2nd (-52 dB) & 3rd (-56 dB) harmonics
    const spec = makeSyntheticSpectrum([{ midi: 36, harmonicAmpsDb: [-72, -52, -56, -60] }]);
    const scores = analyzeSpectrumForPiano(spec, 48000, 8192, null);

    expect(scores[36]).toBeGreaterThan(20);
    expect(scores[36]).toBeGreaterThan(scores[38] + 15);
    expect(scores[36]).toBeGreaterThan(scores[41] + 15);
  });

  it('detects a 3-note chord (C4 + E4 + G4) with latching and rejects stale notes', () => {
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
      sensitivityDb: 13,
      toleranceMode: 'balanced',
      consecutiveHits: hits,
      requiredFrames: 2,
    });
    expect(f1.allMatched).toBe(false);
    expect(f1.newlyMatched.size).toBe(0); // debounce: requires 2 frames

    const f2 = evaluateExpectedNotes(partialScores, baseline, [60, 64, 67], f1.newlyMatched, {
      sensitivityDb: 13,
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
      sensitivityDb: 13,
      toleranceMode: 'balanced',
      consecutiveHits: hits,
      requiredFrames: 2,
    });
    const f4 = evaluateExpectedNotes(gScores, baseline, [60, 64, 67], f2.newlyMatched, {
      sensitivityDb: 13,
      toleranceMode: 'balanced',
      consecutiveHits: hits,
      requiredFrames: 2,
    });
    expect(f4.allMatched).toBe(true);

    // Stale decaying note (same level as baseline) must NOT re-trigger
    const staleBaseline = gScores.slice();
    const staleHits = new Map<number, number>();
    evaluateExpectedNotes(gScores, staleBaseline, [67], new Set(), {
      sensitivityDb: 13,
      toleranceMode: 'balanced',
      consecutiveHits: staleHits,
      requiredFrames: 2,
    });
    const staleResult = evaluateExpectedNotes(gScores, staleBaseline, [67], new Set(), {
      sensitivityDb: 13,
      toleranceMode: 'balanced',
      consecutiveHits: staleHits,
      requiredFrames: 2,
    });
    expect(staleResult.allMatched).toBe(false);
  });
});
