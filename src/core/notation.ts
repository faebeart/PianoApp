import type { PracticeEvent } from '../types';

export type AccidentalPreference = 'sharp' | 'flat';

export interface StaffNotePosition {
  diatonicStep: number; // C4 = 28 (octave * 7 + letterIndex)
  accidental: 'sharp' | 'flat' | null;
  label: string;
}

const SHARP_MAP: Array<{ letter: number; acc: 'sharp' | null; name: string }> = [
  { letter: 0, acc: null, name: 'C' },
  { letter: 0, acc: 'sharp', name: 'C♯' },
  { letter: 1, acc: null, name: 'D' },
  { letter: 1, acc: 'sharp', name: 'D♯' },
  { letter: 2, acc: null, name: 'E' },
  { letter: 3, acc: null, name: 'F' },
  { letter: 3, acc: 'sharp', name: 'F♯' },
  { letter: 4, acc: null, name: 'G' },
  { letter: 4, acc: 'sharp', name: 'G♯' },
  { letter: 5, acc: null, name: 'A' },
  { letter: 5, acc: 'sharp', name: 'A♯' },
  { letter: 6, acc: null, name: 'B' },
];

const FLAT_MAP: Array<{ letter: number; acc: 'flat' | null; name: string }> = [
  { letter: 0, acc: null, name: 'C' },
  { letter: 1, acc: 'flat', name: 'D♭' },
  { letter: 1, acc: null, name: 'D' },
  { letter: 2, acc: 'flat', name: 'E♭' },
  { letter: 2, acc: null, name: 'E' },
  { letter: 3, acc: null, name: 'F' },
  { letter: 4, acc: 'flat', name: 'G♭' },
  { letter: 4, acc: null, name: 'G' },
  { letter: 5, acc: 'flat', name: 'A♭' },
  { letter: 5, acc: null, name: 'A' },
  { letter: 6, acc: 'flat', name: 'B♭' },
  { letter: 6, acc: null, name: 'B' },
];

// Key signatures represented as 12-bit pitch class weights (simple correlation heuristic)
const FLAT_PREF_PCS = new Set([10, 3, 8, 5, 2, 7]); // Bb, Eb, Ab, F, D, G (minor/major flat keys)
const SHARP_ONLY_PCS = new Set([1, 6, 11]); // C#, F#, B

/**
 * Picks `'flat'` or `'sharp'` note spelling for a song based on its pitch-class distribution
 * (e.g. G minor / Bb major / Eb major songs like Dreamland cleanly display Bb & Eb).
 */
export function detectAccidentalPreference(events: PracticeEvent[]): AccidentalPreference {
  const counts = new Array<number>(12).fill(0);
  let total = 0;

  for (const ev of events) {
    for (const n of ev.notes) {
      counts[((n.midi % 12) + 12) % 12]++;
      total++;
    }
  }
  if (total === 0) return 'sharp';

  // Flat indicators: Bb (10), Eb (3), Ab (8), paired with low natural B (11) / E (4)
  const flatScore =
    counts[10] * 1.4 +
    counts[3] * 1.4 +
    counts[8] * 1.0 +
    counts[5] * 0.4 +
    counts[7] * 0.3;

  // Sharp indicators: F# (6), C# (1), G# (8) when B natural (11) / E natural (4) appear strongly
  const sharpScore =
    counts[6] * 1.4 +
    counts[1] * 1.2 +
    counts[11] * 0.9 +
    counts[4] * 0.35;

  // Light tie-breaker when counts are close
  if (Math.abs(flatScore - sharpScore) < 0.5) {
    let fHits = 0;
    let sHits = 0;
    for (let pc = 0; pc < 12; pc++) {
      if (FLAT_PREF_PCS.has(pc)) fHits += counts[pc];
      if (SHARP_ONLY_PCS.has(pc)) sHits += counts[pc];
    }
    return fHits > sHits * 1.5 ? 'flat' : 'sharp';
  }

  return flatScore > sharpScore ? 'flat' : 'sharp';
}

export function midiToStaffNote(
  midi: number,
  pref: AccidentalPreference = 'sharp'
): StaffNotePosition {
  const pc = ((midi % 12) + 12) % 12;
  const octave = Math.floor(midi / 12) - 1;
  const entry = pref === 'flat' ? FLAT_MAP[pc] : SHARP_MAP[pc];
  return {
    diatonicStep: octave * 7 + entry.letter,
    accidental: entry.acc,
    label: `${entry.name}${octave}`,
  };
}

/**
 * Returns the diatonic step values where ledger lines must be drawn for a notehead.
 * Treble lines: E4(30), G4(32), B4(34), D5(36), F5(38).
 * Bass lines:   G2(18), B2(20), D3(22), F3(24), A3(26).
 */
export function computeLedgerLineSteps(
  diatonicStep: number,
  clef: 'treble' | 'bass'
): number[] {
  const bottomLine = clef === 'treble' ? 30 : 18;
  const topLine = clef === 'treble' ? 38 : 26;
  const ledgers: number[] = [];

  if (diatonicStep < bottomLine) {
    for (let s = bottomLine - 2; s >= diatonicStep; s -= 2) {
      ledgers.push(s);
    }
  } else if (diatonicStep > topLine) {
    for (let s = topLine + 2; s <= diatonicStep; s += 2) {
      ledgers.push(s);
    }
  }

  return ledgers;
}

/**
 * Computes horizontal offset units (0 or 1) for sorted ascending diatonic steps in a chord
 * so adjacent seconds (e.g. C4 + D4) sit neatly side-by-side instead of colliding.
 */
export function computeNoteheadOffsets(sortedSteps: number[]): number[] {
  const offsets = new Array<number>(sortedSteps.length).fill(0);
  for (let i = 1; i < sortedSteps.length; i++) {
    if (sortedSteps[i] - sortedSteps[i - 1] <= 1 && offsets[i - 1] === 0) {
      offsets[i] = 1;
    }
  }
  return offsets;
}

export function durationToNoteType(
  durationSec: number
): 'whole' | 'half' | 'quarter' | 'eighth' {
  if (durationSec >= 1.4) return 'whole';
  if (durationSec >= 0.7) return 'half';
  if (durationSec >= 0.28) return 'quarter';
  return 'eighth';
}
