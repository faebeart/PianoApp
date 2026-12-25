import type { CalibrationConfig, DetectedNote, PracticeEvent, ScanProgress } from '../types';
import {
  detectColorHandHints,
  rgbDistance,
  rgbLuma,
  rgbToHex,
  rgbToHsv,
  type RGB,
} from './colorUtils';
import { assignHandsErgonomically, makeNoteAnchorKey } from './handAssigner';
import { computeKeyGeometry } from './music';

export interface FrameColorSample {
  time: number;
  keyColors: Map<number, RGB>;
}

export interface ExtractEventsOptions {
  baselineRgb: Map<number, RGB>;
  colorThreshold: number;
  minDurationSec?: number;
  chordWindowSec?: number;
  minSaturation?: number;
  isBlackKeyFn?: (midi: number) => boolean;
}

interface RawDetectedNote {
  midi: number;
  time: number;
  duration: number;
  rgb: RGB;
}

interface ActiveKeyState {
  startTime: number;
  lastTime: number;
  peakDist: number;
  peakRgb: RGB;
}

function isKeyLit(
  rgb: RGB,
  baseline: RGB,
  threshold: number,
  minSaturation: number
): { lit: boolean; dist: number } {
  const dist = rgbDistance(rgb, baseline);
  if (dist < threshold) {
    return { lit: false, dist };
  }
  const hsv = rgbToHsv(rgb[0], rgb[1], rgb[2]);
  const baseHsv = rgbToHsv(baseline[0], baseline[1], baseline[2]);
  // Accept if clearly colored (Synthesia highlights) OR significant brightness shift (grayscale highlight).
  const isColored = hsv.s >= minSaturation && hsv.v >= 0.18;
  const strongLumaJump = Math.abs(hsv.v - baseHsv.v) >= 0.25 && dist >= threshold * 1.25;
  return { lit: isColored || strongLumaJump, dist };
}

/**
 * Pure frame-sample analyzer that extracts note onsets, filters glitches,
 * clusters hands by color, and groups simultaneous notes into PracticeEvents.
 */
export function extractEventsFromFrameSamples(
  samples: FrameColorSample[],
  options: ExtractEventsOptions
): PracticeEvent[] {
  const {
    baselineRgb,
    colorThreshold,
    minDurationSec = 0.045,
    chordWindowSec = 0.085,
    minSaturation = 0.2,
  } = options;

  if (samples.length === 0) return [];

  const sorted = [...samples].sort((a, b) => a.time - b.time);
  const offThreshold = colorThreshold * 0.72;
  const active = new Map<number, ActiveKeyState>();
  const rawNotes: RawDetectedNote[] = [];

  const closeNote = (midi: number, state: ActiveKeyState, endTime: number) => {
    const duration = Math.max(0, endTime - state.startTime);
    if (duration >= minDurationSec) {
      rawNotes.push({
        midi,
        time: Number(state.startTime.toFixed(3)),
        duration: Number(duration.toFixed(3)),
        rgb: state.peakRgb,
      });
    }
  };

  for (const frame of sorted) {
    for (const [midi, rgb] of frame.keyColors.entries()) {
      const baseline = baselineRgb.get(midi) ?? [18, 22, 30];
      const existing = active.get(midi);

      if (!existing) {
        const check = isKeyLit(rgb, baseline, colorThreshold, minSaturation);
        if (check.lit) {
          active.set(midi, {
            startTime: frame.time,
            lastTime: frame.time,
            peakDist: check.dist,
            peakRgb: rgb,
          });
        }
      } else {
        const check = isKeyLit(rgb, baseline, offThreshold, minSaturation * 0.7);
        if (check.lit) {
          existing.lastTime = frame.time;
          if (check.dist > existing.peakDist) {
            existing.peakDist = check.dist;
            existing.peakRgb = rgb;
          }
        } else {
          closeNote(midi, existing, frame.time);
          active.delete(midi);
        }
      }
    }
  }

  // Close any notes still active at the end of the scan window.
  const finalTime = sorted[sorted.length - 1].time;
  for (const [midi, state] of active.entries()) {
    closeNote(midi, state, Math.max(finalTime, state.lastTime));
  }

  if (rawNotes.length === 0) return [];

  rawNotes.sort((a, b) => a.time - b.time || a.midi - b.midi);
  const rawHints = detectColorHandHints(rawNotes.map((n) => ({ midi: n.midi, rgb: n.rgb })));
  const hasTwoColors = rawHints.some((h) => h !== null);

  const notesWithHint: Array<DetectedNote & { colorHint: 'left' | 'right' | null }> = rawNotes.map(
    (n, idx) => ({
      midi: n.midi,
      time: n.time,
      duration: n.duration,
      hand: rawHints[idx] ?? (n.midi < 60 ? 'left' : 'right'),
      color: rgbToHex(n.rgb[0], n.rgb[1], n.rgb[2]),
      colorHint: rawHints[idx],
    })
  );

  // Group notes whose onsets fall within chordWindowSec into PracticeEvents.
  const events: PracticeEvent[] = [];
  const colorHints = new Map<string, 'left' | 'right'>();

  for (const item of notesWithHint) {
    const note: DetectedNote = {
      midi: item.midi,
      time: item.time,
      duration: item.duration,
      hand: item.hand,
      color: item.color,
    };

    const current = events[events.length - 1];
    if (current && note.time - current.time <= chordWindowSec) {
      if (!current.notes.some((existing) => existing.midi === note.midi)) {
        current.notes.push(note);
        current.notes.sort((a, b) => a.midi - b.midi);
        if (item.colorHint) {
          colorHints.set(makeNoteAnchorKey(current.id, note.midi), item.colorHint);
        }
      }
    } else {
      const evId = events.length;
      events.push({
        id: evId,
        time: note.time,
        notes: [note],
      });
      if (item.colorHint) {
        colorHints.set(makeNoteAnchorKey(evId, note.midi), item.colorHint);
      }
    }
  }

  return assignHandsErgonomically(events, {
    colorHints,
    recolorMonochrome: !hasTwoColors,
  });
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function waitForSeek(video: HTMLVideoElement, targetTime: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Scan aborted', 'AbortError'));
      return;
    }

    const clamped = Math.max(0, Math.min(Math.max(0, video.duration - 0.01), targetTime));
    if (Math.abs(video.currentTime - clamped) < 0.004 && video.readyState >= 2) {
      resolve();
      return;
    }

    let settled = false;
    const cleanup = () => {
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('error', onError);
      signal?.removeEventListener('abort', onAbort);
      clearTimeout(timer);
    };

    const onSeeked = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    };

    const onError = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    };

    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new DOMException('Scan aborted', 'AbortError'));
    };

    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    }, 1500);

    video.addEventListener('seeked', onSeeked, { once: true });
    video.addEventListener('error', onError, { once: true });
    signal?.addEventListener('abort', onAbort, { once: true });

    try {
      video.currentTime = clamped;
    } catch {
      cleanup();
      resolve();
    }
  });
}

function sample3x3Rgb(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  normX: number,
  normY: number
): RGB {
  const cx = Math.max(0, Math.min(width - 1, Math.round(normX * (width - 1))));
  const cy = Math.max(0, Math.min(height - 1, Math.round(normY * (height - 1))));

  let r = 0;
  let g = 0;
  let b = 0;
  let count = 0;

  for (let dy = -1; dy <= 1; dy++) {
    const y = cy + dy;
    if (y < 0 || y >= height) continue;
    for (let dx = -1; dx <= 1; dx++) {
      const x = cx + dx;
      if (x < 0 || x >= width) continue;
      const idx = (y * width + x) * 4;
      r += data[idx];
      g += data[idx + 1];
      b += data[idx + 2];
      count++;
    }
  }

  if (count === 0) return [0, 0, 0];
  return [r / count, g / count, b / count];
}

/**
 * Scans a local HTMLVideoElement across [startTime..endTime] using an offscreen
 * canvas to extract Synthesia note events via color deviation from median baseline.
 */
export async function scanVideoFile(
  video: HTMLVideoElement,
  calibration: CalibrationConfig,
  onProgress: (progress: ScanProgress) => void,
  abortSignal?: AbortSignal
): Promise<PracticeEvent[]> {
  if (!video.videoWidth || !video.videoHeight || !Number.isFinite(video.duration)) {
    throw new Error('Video ist noch nicht vollständig geladen.');
  }

  video.pause();
  const maxWidth = 960;
  const scale = Math.min(1, maxWidth / video.videoWidth);
  const width = Math.max(160, Math.round(video.videoWidth * scale));
  const height = Math.max(90, Math.round(video.videoHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    throw new Error('Canvas-Kontext konnte nicht erstellt werden.');
  }

  const keys = computeKeyGeometry(calibration.startMidi, calibration.endMidi, calibration.rect, {
    scanMode: calibration.scanMode,
    whiteSampleYRatio: calibration.whiteSampleYRatio,
    blackSampleYRatio: calibration.blackSampleYRatio,
    aboveOffsetRatio: calibration.aboveOffsetRatio,
  });

  const startTime = Math.max(0, calibration.startTime);
  const endTime = Math.min(video.duration, calibration.endTime > startTime ? calibration.endTime : video.duration);
  const totalDuration = Math.max(0.1, endTime - startTime);
  const stepSec = Math.max(0.025, calibration.stepMs / 1000);

  // Step A: Estimate median unlit baseline RGB across up to 15 evenly spaced frames.
  const baselineSamples = 15;
  const perKeyR = new Map<number, number[]>();
  const perKeyG = new Map<number, number[]>();
  const perKeyB = new Map<number, number[]>();
  for (const key of keys) {
    perKeyR.set(key.midi, []);
    perKeyG.set(key.midi, []);
    perKeyB.set(key.midi, []);
  }

  for (let i = 0; i < baselineSamples; i++) {
    const t = startTime + (totalDuration * (i + 0.5)) / baselineSamples;
    await waitForSeek(video, t, abortSignal);
    ctx.drawImage(video, 0, 0, width, height);
    const frameData = ctx.getImageData(0, 0, width, height).data;

    const frameColors = new Map<number, RGB>();
    let lumaSum = 0;
    for (const key of keys) {
      const rgb = sample3x3Rgb(frameData, width, height, key.sampleX, key.sampleY);
      frameColors.set(key.midi, rgb);
      lumaSum += rgbLuma(rgb);
    }

    const avgLuma = keys.length > 0 ? lumaSum / keys.length : 0;
    // Skip near-black transition/title frames.
    if (avgLuma >= 12 || calibration.scanMode === 'above_keys') {
      for (const [midi, rgb] of frameColors.entries()) {
        perKeyR.get(midi)!.push(rgb[0]);
        perKeyG.get(midi)!.push(rgb[1]);
        perKeyB.get(midi)!.push(rgb[2]);
      }
    }

    onProgress({
      phase: 'baseline',
      progress: ((i + 1) / baselineSamples) * 0.12,
      currentTime: t,
      totalDuration,
      detectedNotes: 0,
    });
  }

  const baselineRgb = new Map<number, RGB>();
  for (const key of keys) {
    const rs = perKeyR.get(key.midi)!;
    const gs = perKeyG.get(key.midi)!;
    const bs = perKeyB.get(key.midi)!;
    baselineRgb.set(
      key.midi,
      rs.length > 0 ? [median(rs), median(gs), median(bs)] : [15, 18, 25]
    );
  }

  // Step B: Frame-by-frame sampling.
  const samples: FrameColorSample[] = [];
  const totalSteps = Math.max(1, Math.ceil(totalDuration / stepSec));
  let stepIndex = 0;
  let runningTransitions = 0;
  const prevLit = new Set<number>();

  for (let t = startTime; t <= endTime + 0.0001; t += stepSec) {
    const clampedT = Math.min(endTime, t);
    await waitForSeek(video, clampedT, abortSignal);
    ctx.drawImage(video, 0, 0, width, height);
    const frameData = ctx.getImageData(0, 0, width, height).data;

    const keyColors = new Map<number, RGB>();
    for (const key of keys) {
      const rgb = sample3x3Rgb(frameData, width, height, key.sampleX, key.sampleY);
      keyColors.set(key.midi, rgb);

      const baseline = baselineRgb.get(key.midi)!;
      const lit = isKeyLit(rgb, baseline, calibration.colorThreshold, 0.2).lit;
      if (lit && !prevLit.has(key.midi)) {
        prevLit.add(key.midi);
        runningTransitions++;
      } else if (!lit && prevLit.has(key.midi)) {
        prevLit.delete(key.midi);
      }
    }

    samples.push({ time: clampedT, keyColors });
    stepIndex++;

    if (stepIndex % 3 === 0 || clampedT >= endTime) {
      onProgress({
        phase: 'scanning',
        progress: 0.12 + Math.min(1, stepIndex / totalSteps) * 0.85,
        currentTime: clampedT,
        totalDuration,
        detectedNotes: runningTransitions,
      });
    }
  }

  onProgress({
    phase: 'finalizing',
    progress: 0.98,
    currentTime: endTime,
    totalDuration,
    detectedNotes: runningTransitions,
  });

  const events = extractEventsFromFrameSamples(samples, {
    baselineRgb,
    colorThreshold: calibration.colorThreshold,
    minDurationSec: Math.max(0.04, stepSec * 1.1),
  });

  onProgress({
    phase: 'finalizing',
    progress: 1,
    currentTime: endTime,
    totalDuration,
    detectedNotes: events.reduce((acc, ev) => acc + ev.notes.length, 0),
  });

  return events;
}
