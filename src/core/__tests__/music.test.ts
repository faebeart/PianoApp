import { describe, expect, it } from 'vitest';
import {
  computeKeyGeometry,
  isBlackKey,
  midiToFreq,
  midiToNoteName,
} from '../music';

describe('music helpers', () => {
  it('computes accurate MIDI frequencies and note names', () => {
    expect(midiToFreq(69)).toBeCloseTo(440, 5);
    expect(midiToFreq(60)).toBeCloseTo(261.6256, 3);
    expect(midiToNoteName(60)).toBe('C4');
    expect(midiToNoteName(61)).toBe('C#4');
    expect(midiToNoteName(21)).toBe('A0');
    expect(midiToNoteName(108)).toBe('C8');
  });

  it('produces exact 88-key count (52 white, 36 black) with monotonic sample X', () => {
    const rect = { x: 0.05, y: 0.72, width: 0.9, height: 0.24 };
    const keys = computeKeyGeometry(21, 108, rect);

    expect(keys).toHaveLength(88);
    expect(keys.filter((k) => !k.isBlack)).toHaveLength(52);
    expect(keys.filter((k) => k.isBlack)).toHaveLength(36);

    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      expect(k.sampleX).toBeGreaterThanOrEqual(rect.x);
      expect(k.sampleX).toBeLessThanOrEqual(rect.x + rect.width);
      expect(k.sampleY).toBeGreaterThanOrEqual(rect.y);
      expect(k.sampleY).toBeLessThanOrEqual(rect.y + rect.height);
      if (i > 0) {
        expect(k.sampleX).toBeGreaterThan(keys[i - 1].sampleX);
      }
      expect(k.isBlack).toBe(isBlackKey(k.midi));
    }
  });

  it('places sampleY above the keyboard rectangle in above_keys mode', () => {
    const rect = { x: 0, y: 0.75, width: 1, height: 0.2 };
    const keys = computeKeyGeometry(36, 84, rect, {
      scanMode: 'above_keys',
      aboveOffsetRatio: 0.15,
    });
    for (const k of keys) {
      expect(k.sampleY).toBeLessThan(rect.y);
      expect(k.sampleY).toBeGreaterThan(0);
    }
  });
});
