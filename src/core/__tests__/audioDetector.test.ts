import { describe, expect, it } from 'vitest';
import {
  analyzeSpectrumForPiano,
  evaluateExpectedNotes,
  updateDownwardBaseline,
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
  it('blocks inaudible silence and mic self-noise spurs via absolute noiseGateDb', () => {
    // Faint -105 dB electrical spur sitting next to -145 dB digital silence bins (fake +40 dB relative SNR!)
    const silenceSpec = makeSyntheticSpectrum(
      [{ midi: 60, harmonicAmpsDb: [-105, -108, -110] }],
      48000,
      8192,
      -145
    );
    const scores = analyzeSpectrumForPiano(silenceSpec, 48000, 8192, null, -68);
    expect(scores[60]).toBeLessThanOrEqual(0);

    const hits = new Map<number, number>();
    const baseline = new Float32Array(128).fill(0);
    for (let i = 0; i < 5; i++) {
      const res = evaluateExpectedNotes(scores, baseline, [60], new Set(), {
        sensitivityDb: 6,
        toleranceMode: 'balanced',
        consecutiveHits: hits,
        requiredFrames: 3,
        rmsLevel: 0.2,
        minRms: 0.01,
      });
      expect(res.allMatched).toBe(false);
    }
  });

  it('blocks triggers when RMS volume gate is closed (quiet room)', () => {
    const spec = makeSyntheticSpectrum([{ midi: 60, harmonicAmpsDb: [-50, -56, -64] }]);
    const scores = analyzeSpectrumForPiano(spec, 48000, 8192, null, -68);
    const hits = new Map<number, number>();
    const baseline = new Float32Array(128).fill(0);

    for (let i = 0; i < 5; i++) {
      const res = evaluateExpectedNotes(scores, baseline, [60], new Set(), {
        sensitivityDb: 12,
        toleranceMode: 'balanced',
        consecutiveHits: hits,
        requiredFrames: 3,
        rmsLevel: 0.004,
        minRms: 0.012,
      });
      expect(res.allMatched).toBe(false);
    }
  });

  it('never self-triggers on a steady sustained tone or room hum', () => {
    const humSpec = makeSyntheticSpectrum([{ midi: 67, harmonicAmpsDb: [-50, -56, -62] }]);
    const scores = analyzeSpectrumForPiano(humSpec, 48000, 8192, null, -68);
    const baseline = scores.slice();
    const hits = new Map<number, number>();

    // Simulate 50 frames (~1 second) of unchanged sustained tone
    for (let i = 0; i < 50; i++) {
      updateDownwardBaseline(baseline, scores);
      const res = evaluateExpectedNotes(scores, baseline, [67], new Set(), {
        sensitivityDb: 12,
        toleranceMode: 'balanced',
        consecutiveHits: hits,
        requiredFrames: 3,
        rmsLevel: 0.15,
        minRms: 0.01,
      });
      expect(res.allMatched).toBe(false);
    }
  });

  it('rejects faint overtone ghost of a much louder wrong note (dominance check)', () => {
    // Loud C3 (-32 dB) with weak ghost at E4 (-54 dB) -> expecting E4 (64) must NOT trigger
    const spec = makeSyntheticSpectrum([
      { midi: 48, harmonicAmpsDb: [-32, -36, -40, -46] },
      { midi: 64, harmonicAmpsDb: [-54, -62] },
    ]);
    const scores = analyzeSpectrumForPiano(spec, 48000, 8192, null, -68);
    expect(scores[48]).toBeGreaterThan(scores[64] + 12);

    const hits = new Map<number, number>();
    const baseline = new Float32Array(128).fill(0);
    for (let i = 0; i < 5; i++) {
      const res = evaluateExpectedNotes(scores, baseline, [64], new Set(), {
        sensitivityDb: 12,
        toleranceMode: 'balanced',
        consecutiveHits: hits,
        requiredFrames: 3,
        rmsLevel: 0.25,
        minRms: 0.01,
      });
      expect(res.allMatched).toBe(false);
    }
  });

  it('scores a detuned (-25 cents) mid-range note with weak upper harmonics strongly', () => {
    const spec = makeSyntheticSpectrum([
      { midi: 64, harmonicAmpsDb: [-50, -76], detuneCents: -25 },
    ]);
    const scores = analyzeSpectrumForPiano(spec, 48000, 8192, null, -68);

    expect(scores[64]).toBeGreaterThan(14);
    expect(scores[62]).toBeLessThan(6);
  });

  it('scores bass G2 (43) above 12 dB even with completely attenuated fundamental (Android mic)', () => {
    const spec = makeSyntheticSpectrum([{ midi: 43, harmonicAmpsDb: [-88, -50, -54, -68] }]);
    const scores = analyzeSpectrumForPiano(spec, 48000, 8192, null, -68);

    expect(scores[43]).toBeGreaterThan(12);
    expect(scores[43]).toBeGreaterThan(scores[45] + 10);
  });

  it('detects a 3-note rolled chord (C4 + E4 + G4) with 3-frame debounce and latching', () => {
    const partialSpec = makeSyntheticSpectrum([
      { midi: 60, harmonicAmpsDb: [-48, -54, -62, -70] },
      { midi: 64, harmonicAmpsDb: [-48, -54, -62, -70] },
    ]);
    const partialScores = analyzeSpectrumForPiano(partialSpec, 48000, 8192, null, -68);
    const hits = new Map<number, number>();
    const baseline = new Float32Array(128).fill(0);
    let matched = new Set<number>();

    // First 2 frames: debounced, not yet latched
    for (let i = 0; i < 2; i++) {
      const res = evaluateExpectedNotes(partialScores, baseline, [60, 64, 67], matched, {
        sensitivityDb: 12,
        toleranceMode: 'balanced',
        consecutiveHits: hits,
        requiredFrames: 3,
        rmsLevel: 0.2,
        minRms: 0.01,
      });
      matched = res.newlyMatched;
      expect(matched.size).toBe(0);
    }

    // 3rd frame latches C4 + E4
    const f3 = evaluateExpectedNotes(partialScores, baseline, [60, 64, 67], matched, {
      sensitivityDb: 12,
      toleranceMode: 'balanced',
      consecutiveHits: hits,
      requiredFrames: 3,
      rmsLevel: 0.2,
      minRms: 0.01,
    });
    expect(f3.newlyMatched.has(60)).toBe(true);
    expect(f3.newlyMatched.has(64)).toBe(true);
    expect(f3.allMatched).toBe(false);

    // Finish roll with G4 for 3 frames
    const gSpec = makeSyntheticSpectrum([{ midi: 67, harmonicAmpsDb: [-48, -54, -62, -70] }]);
    const gScores = analyzeSpectrumForPiano(gSpec, 48000, 8192, null, -68);
    matched = f3.newlyMatched;
    let done = false;
    for (let i = 0; i < 3; i++) {
      const res = evaluateExpectedNotes(gScores, baseline, [60, 64, 67], matched, {
        sensitivityDb: 12,
        toleranceMode: 'balanced',
        consecutiveHits: hits,
        requiredFrames: 3,
        rmsLevel: 0.2,
        minRms: 0.01,
      });
      matched = res.newlyMatched;
      done = res.allMatched;
    }
    expect(done).toBe(true);
  });

  it('unlocks a repeated note after genuine decay using downward-only baseline', () => {
    const gSpec = makeSyntheticSpectrum([{ midi: 67, harmonicAmpsDb: [-48, -56, -64] }]);
    const gScores = analyzeSpectrumForPiano(gSpec, 48000, 8192, null, -68);
    const quietScores = new Float32Array(128).fill(0);
    const baseline = gScores.slice();

    // Note genuinely fades out -> downward baseline drops immediately
    updateDownwardBaseline(baseline, quietScores);
    expect(baseline[67]).toBe(0);

    // User re-strikes G4 for 3 frames -> matches cleanly!
    const hits = new Map<number, number>();
    let matched = new Set<number>();
    let done = false;
    for (let i = 0; i < 3; i++) {
      const res = evaluateExpectedNotes(gScores, baseline, [67], matched, {
        sensitivityDb: 12,
        toleranceMode: 'balanced',
        consecutiveHits: hits,
        requiredFrames: 3,
        rmsLevel: 0.2,
        minRms: 0.01,
      });
      matched = res.newlyMatched;
      done = res.allMatched;
    }
    expect(done).toBe(true);
  });

  it('matches G3 (55) when expecting G2 (43) only when octaveFlexible is enabled', () => {
    const g3Spec = makeSyntheticSpectrum([{ midi: 55, harmonicAmpsDb: [-48, -54, -64] }]);
    const scores = analyzeSpectrumForPiano(g3Spec, 48000, 8192, null, -68);
    const baseline = new Float32Array(128).fill(0);

    const strictHits = new Map<number, number>();
    let strictDone = false;
    for (let i = 0; i < 3; i++) {
      strictDone = evaluateExpectedNotes(scores, baseline, [43], new Set(), {
        sensitivityDb: 12,
        toleranceMode: 'balanced',
        octaveFlexible: false,
        consecutiveHits: strictHits,
        requiredFrames: 3,
        rmsLevel: 0.2,
        minRms: 0.01,
      }).allMatched;
    }
    expect(strictDone).toBe(false);

    const flexHits = new Map<number, number>();
    let flexDone = false;
    for (let i = 0; i < 3; i++) {
      flexDone = evaluateExpectedNotes(scores, baseline, [43], new Set(), {
        sensitivityDb: 12,
        toleranceMode: 'balanced',
        octaveFlexible: true,
        consecutiveHits: flexHits,
        requiredFrames: 3,
        rmsLevel: 0.2,
        minRms: 0.01,
      }).allMatched;
    }
    expect(flexDone).toBe(true);
  });
});
