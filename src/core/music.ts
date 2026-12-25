import type { KeyGeometry, KeyRangePreset, NormalizedRect, ScanMode } from '../types';

export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;

const BLACK_KEY_PITCH_CLASSES = new Set([1, 3, 6, 8, 10]);

export const KEY_RANGE_PRESETS: Record<
  Exclude<KeyRangePreset, 'custom'>,
  { label: string; startMidi: number; endMidi: number }
> = {
  '88': { label: '88 Tasten (A0–C8)', startMidi: 21, endMidi: 108 },
  '76': { label: '76 Tasten (E1–G7)', startMidi: 28, endMidi: 103 },
  '61': { label: '61 Tasten (C2–C7)', startMidi: 36, endMidi: 96 },
  '49': { label: '49 Tasten (C2–C6)', startMidi: 36, endMidi: 84 },
};

export function isBlackKey(midi: number): boolean {
  const pc = ((midi % 12) + 12) % 12;
  return BLACK_KEY_PITCH_CLASSES.has(pc);
}

export function midiToNoteName(midi: number): string {
  const pc = ((midi % 12) + 12) % 12;
  const octave = Math.floor(midi / 12) - 1;
  return `${NOTE_NAMES[pc]}${octave}`;
}

export function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export function formatTime(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export interface KeyGeometryOptions {
  scanMode?: ScanMode;
  whiteSampleYRatio?: number;
  blackSampleYRatio?: number;
  aboveOffsetRatio?: number;
}

/**
 * Computes normalized [0..1] geometry and sampling points for every piano key
 * within the calibrated keyboard bounding rectangle.
 */
export function computeKeyGeometry(
  startMidi: number,
  endMidi: number,
  rect: NormalizedRect,
  options: KeyGeometryOptions = {}
): KeyGeometry[] {
  const {
    scanMode = 'keys',
    whiteSampleYRatio = 0.8,
    blackSampleYRatio = 0.34,
    aboveOffsetRatio = 0.12,
  } = options;

  const clampedStart = Math.max(0, Math.min(127, Math.round(startMidi)));
  const clampedEnd = Math.max(clampedStart, Math.min(127, Math.round(endMidi)));

  let whiteCount = 0;
  for (let m = clampedStart; m <= clampedEnd; m++) {
    if (!isBlackKey(m)) whiteCount++;
  }
  if (whiteCount === 0) return [];

  const whiteW = rect.width / whiteCount;
  const blackW = whiteW * 0.6;
  const blackH = rect.height * 0.62;
  const aboveY = Math.max(0.005, rect.y - rect.height * aboveOffsetRatio);

  const keys: KeyGeometry[] = [];
  let whiteIndex = 0;

  for (let m = clampedStart; m <= clampedEnd; m++) {
    const black = isBlackKey(m);
    if (!black) {
      const x = rect.x + whiteIndex * whiteW;
      const sampleX = x + whiteW / 2;
      const sampleY =
        scanMode === 'above_keys'
          ? aboveY
          : Math.min(0.995, Math.max(0.005, rect.y + rect.height * whiteSampleYRatio));

      keys.push({
        midi: m,
        isBlack: false,
        x,
        y: rect.y,
        width: whiteW,
        height: rect.height,
        sampleX,
        sampleY,
      });
      whiteIndex++;
    } else {
      // A black key sits centered over the boundary between the previous white key and next white key.
      const boundaryX = rect.x + whiteIndex * whiteW;
      const x = boundaryX - blackW / 2;
      const sampleX = Math.min(0.995, Math.max(0.005, boundaryX));
      const sampleY =
        scanMode === 'above_keys'
          ? aboveY
          : Math.min(0.995, Math.max(0.005, rect.y + rect.height * blackSampleYRatio));

      keys.push({
        midi: m,
        isBlack: true,
        x,
        y: rect.y,
        width: blackW,
        height: blackH,
        sampleX,
        sampleY,
      });
    }
  }

  return keys;
}

export function detectPresetForRange(startMidi: number, endMidi: number): KeyRangePreset {
  for (const key of ['88', '76', '61', '49'] as const) {
    const preset = KEY_RANGE_PRESETS[key];
    if (preset.startMidi === startMidi && preset.endMidi === endMidi) {
      return key;
    }
  }
  return 'custom';
}
