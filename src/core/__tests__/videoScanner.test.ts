import { describe, expect, it } from 'vitest';
import type { RGB } from '../colorUtils';
import { extractEventsFromFrameSamples, type FrameColorSample } from '../videoScanner';

describe('videoScanner event extraction', () => {
  it('extracts chords, filters 1-frame glitches, and separates left/right hands by color', () => {
    const whiteBase: RGB = [235, 235, 235];
    const blackBase: RGB = [20, 20, 24];
    const leftBlue: RGB = [50, 110, 250];
    const rightGreen: RGB = [40, 225, 110];

    const trackedMidis = [48, 55, 60, 64, 67, 62];
    const baseline = new Map<number, RGB>();
    for (const m of trackedMidis) {
      baseline.set(m, m === 62 ? blackBase : whiteBase);
    }

    const makeFrame = (time: number, overrides: Record<number, RGB>): FrameColorSample => {
      const keyColors = new Map<number, RGB>();
      for (const m of trackedMidis) {
        keyColors.set(m, overrides[m] ?? baseline.get(m)!);
      }
      return { time, keyColors };
    };

    const samples: FrameColorSample[] = [
      // Idle
      makeFrame(0.0, {}),
      makeFrame(0.04, {}),
      // 1-frame glitch on 62 (must be ignored because duration < 0.045s)
      makeFrame(0.08, { 62: rightGreen }),
      makeFrame(0.12, {}),
      // Left-hand note C3 (48) at 0.20s
      makeFrame(0.2, { 48: leftBlue }),
      makeFrame(0.24, { 48: leftBlue }),
      makeFrame(0.28, { 48: leftBlue }),
      makeFrame(0.32, { 48: leftBlue }),
      makeFrame(0.36, {}),
      // Right-hand C major triad (60, 64, 67) staggered within 40ms -> grouped into 1 chord event
      makeFrame(0.5, { 60: rightGreen, 64: rightGreen }),
      makeFrame(0.54, { 60: rightGreen, 64: rightGreen, 67: rightGreen }),
      makeFrame(0.58, { 60: rightGreen, 64: rightGreen, 67: rightGreen }),
      makeFrame(0.62, { 60: rightGreen, 64: rightGreen, 67: rightGreen }),
      makeFrame(0.66, {}),
      // Left-hand note G3 (55) at 0.80s
      makeFrame(0.8, { 55: leftBlue }),
      makeFrame(0.84, { 55: leftBlue }),
      makeFrame(0.88, { 55: leftBlue }),
      makeFrame(0.92, {}),
    ];

    const events = extractEventsFromFrameSamples(samples, {
      baselineRgb: baseline,
      colorThreshold: 45,
      minDurationSec: 0.045,
      chordWindowSec: 0.085,
    });

    expect(events).toHaveLength(3);

    // Event 0: Left-hand C3
    expect(events[0].notes.map((n) => n.midi)).toEqual([48]);
    expect(events[0].notes[0].hand).toBe('left');

    // Event 1: Right-hand C-E-G chord
    expect(events[1].notes.map((n) => n.midi)).toEqual([60, 64, 67]);
    expect(events[1].notes.every((n) => n.hand === 'right')).toBe(true);

    // Event 2: Left-hand G3
    expect(events[2].notes.map((n) => n.midi)).toEqual([55]);
    expect(events[2].notes[0].hand).toBe('left');
  });
});
