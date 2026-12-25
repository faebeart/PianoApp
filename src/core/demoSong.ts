import type { DetectedNote, PracticeEvent, SongData } from '../types';

export const DEMO_SONG_FINGERPRINT = 'builtin::ode-to-joy-demo::v1';

const RH_COLOR = '#38bdf8'; // cyan
const LH_COLOR = '#a78bfa'; // violet

function note(midi: number, time: number, duration: number, hand: 'left' | 'right'): DetectedNote {
  return {
    midi,
    time: Number(time.toFixed(3)),
    duration: Number(duration.toFixed(3)),
    hand,
    color: hand === 'right' ? RH_COLOR : LH_COLOR,
  };
}

/**
 * Built-in Synthesia demo song ("Ode an die Freude", Beethoven) with two hands
 * and left-hand bass chords so users can immediately test acoustic Wait-Mode,
 * "10 Schritte zurück", and A-B looping on Android without needing an .mp4 file.
 */
export function createDemoSong(): SongData {
  const beat = 0.75; // ~80 BPM comfortable practice tempo
  const start = 1.6;
  const t = (b: number) => start + b * beat;

  const rawEvents: Array<{ b: number; notes: DetectedNote[] }> = [
    // Phrase 1: E E F G | G F E D | C C D E | E. D D
    { b: 0, notes: [note(48, t(0), beat * 3.6, 'left'), note(55, t(0), beat * 3.6, 'left'), note(64, t(0), beat * 0.9, 'right')] },
    { b: 1, notes: [note(64, t(1), beat * 0.9, 'right')] },
    { b: 2, notes: [note(65, t(2), beat * 0.9, 'right')] },
    { b: 3, notes: [note(67, t(3), beat * 0.9, 'right')] },

    { b: 4, notes: [note(43, t(4), beat * 3.6, 'left'), note(50, t(4), beat * 3.6, 'left'), note(67, t(4), beat * 0.9, 'right')] },
    { b: 5, notes: [note(65, t(5), beat * 0.9, 'right')] },
    { b: 6, notes: [note(64, t(6), beat * 0.9, 'right')] },
    { b: 7, notes: [note(62, t(7), beat * 0.9, 'right')] },

    { b: 8, notes: [note(48, t(8), beat * 3.6, 'left'), note(55, t(8), beat * 3.6, 'left'), note(60, t(8), beat * 0.9, 'right')] },
    { b: 9, notes: [note(60, t(9), beat * 0.9, 'right')] },
    { b: 10, notes: [note(62, t(10), beat * 0.9, 'right')] },
    { b: 11, notes: [note(64, t(11), beat * 0.9, 'right')] },

    { b: 12, notes: [note(43, t(12), beat * 3.6, 'left'), note(55, t(12), beat * 3.6, 'left'), note(64, t(12), beat * 1.4, 'right')] },
    { b: 13.5, notes: [note(62, t(13.5), beat * 0.45, 'right')] },
    { b: 14, notes: [note(62, t(14), beat * 1.8, 'right')] },

    // Phrase 2: E E F G | G F E D | C C D E | D. C C
    { b: 16, notes: [note(48, t(16), beat * 3.6, 'left'), note(52, t(16), beat * 3.6, 'left'), note(64, t(16), beat * 0.9, 'right')] },
    { b: 17, notes: [note(64, t(17), beat * 0.9, 'right')] },
    { b: 18, notes: [note(65, t(18), beat * 0.9, 'right')] },
    { b: 19, notes: [note(67, t(19), beat * 0.9, 'right')] },

    { b: 20, notes: [note(43, t(20), beat * 3.6, 'left'), note(50, t(20), beat * 3.6, 'left'), note(67, t(20), beat * 0.9, 'right')] },
    { b: 21, notes: [note(65, t(21), beat * 0.9, 'right')] },
    { b: 22, notes: [note(64, t(22), beat * 0.9, 'right')] },
    { b: 23, notes: [note(62, t(23), beat * 0.9, 'right')] },

    { b: 24, notes: [note(48, t(24), beat * 1.8, 'left'), note(60, t(24), beat * 0.9, 'right')] },
    { b: 25, notes: [note(60, t(25), beat * 0.9, 'right')] },
    { b: 26, notes: [note(53, t(26), beat * 1.8, 'left'), note(62, t(26), beat * 0.9, 'right')] },
    { b: 27, notes: [note(64, t(27), beat * 0.9, 'right')] },

    { b: 28, notes: [note(43, t(28), beat * 1.8, 'left'), note(55, t(28), beat * 1.8, 'left'), note(62, t(28), beat * 1.4, 'right')] },
    { b: 29.5, notes: [note(60, t(29.5), beat * 0.45, 'right')] },
    { b: 30, notes: [note(48, t(30), beat * 2.2, 'left'), note(52, t(30), beat * 2.2, 'left'), note(55, t(30), beat * 2.2, 'left'), note(60, t(30), beat * 2.2, 'right')] },
  ];

  const events: PracticeEvent[] = rawEvents.map((ev, id) => ({
    id,
    time: Number(t(ev.b).toFixed(3)),
    notes: [...ev.notes].sort((a, b) => a.midi - b.midi),
  }));

  const duration = Number((t(33)).toFixed(2));

  return {
    version: 1,
    fingerprint: DEMO_SONG_FINGERPRINT,
    title: 'Ode an die Freude (Demo)',
    duration,
    calibration: {
      rect: { x: 0, y: 0.72, width: 1, height: 0.28 },
      startMidi: 36,
      endMidi: 84,
      scanMode: 'keys',
      whiteSampleYRatio: 0.8,
      blackSampleYRatio: 0.34,
      aboveOffsetRatio: 0.12,
      colorThreshold: 48,
      stepMs: 40,
      startTime: 0,
      endTime: duration,
    },
    events,
    createdAt: Date.now(),
  };
}
