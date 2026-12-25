import type { PracticeEvent } from '../types';

export type AccidentalPreference = 'sharp' | 'flat';
export type DisplayAccidental = 'sharp' | 'flat' | 'natural' | null;
export type NoteType = 'whole' | 'half' | 'quarter' | 'eighth';

export interface StaffNotePosition {
  diatonicStep: number; // C4 = 28 (octave * 7 + letterIndex)
  accidental: 'sharp' | 'flat' | null;
  label: string;
}

export interface KeyAwareStaffNote extends StaffNotePosition {
  displayAccidental: DisplayAccidental;
}

export interface KeySignatureInfo {
  fifths: number; // -6..+6
  preference: AccidentalPreference;
  label: string;
  alteredLetters: Map<number, 'sharp' | 'flat'>; // letterIndex 0..6 (C..B)
  trebleSteps: number[];
  bassSteps: number[];
}

export interface BeamGroup {
  startSlot: number;
  endSlot: number;
  slots: number[];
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

// Standard order of sharps (F, C, G, D, A, E) & flats (B, E, A, D, G, C)
const SHARP_ORDER_LETTERS = [3, 0, 4, 1, 5, 2];
const FLAT_ORDER_LETTERS = [6, 2, 5, 1, 4, 0];

// Engraving positions (diatonicStep) for key signatures on treble & bass staves
const TREBLE_SHARP_STEPS = [38, 35, 39, 36, 33, 37]; // F5 C5 G5 D5 A4 E5
const BASS_SHARP_STEPS = [24, 21, 25, 22, 19, 23];   // F3 C3 G3 D3 A2 E3
const TREBLE_FLAT_STEPS = [34, 37, 33, 36, 32, 35];  // B4 E5 A4 D5 G4 C5
const BASS_FLAT_STEPS = [20, 23, 19, 22, 18, 21];    // B2 E3 A2 D3 G2 C3

const KEY_LABELS: Record<number, string> = {
  [-6]: '6♭ (G♭/E♭m)',
  [-5]: '5♭ (D♭/B♭m)',
  [-4]: '4♭ (A♭/Fm)',
  [-3]: '3♭ (E♭/Cm)',
  [-2]: '2♭ (B♭/Gm)',
  [-1]: '1♭ (F/Dm)',
  0: 'C/Am',
  1: '1♯ (G/Em)',
  2: '2♯ (D/Bm)',
  3: '3♯ (A/F♯m)',
  4: '4♯ (E/C♯m)',
  5: '5♯ (B/G♯m)',
  6: '6♯ (F♯/D♯m)',
};

// Major-scale pitch classes per fifths count (C major = 0)
const BASE_MAJOR_PCS = [0, 2, 4, 5, 7, 9, 11];

function keyPitchClasses(fifths: number): Set<number> {
  const shift = ((fifths * 7) % 12 + 12) % 12;
  return new Set(BASE_MAJOR_PCS.map((pc) => (pc + shift) % 12));
}

/**
 * Detects the best-fitting key signature (`fifths` in -6..+6) for a piece by correlating
 * note pitch-class frequencies against all 13 major / relative-minor diatonic scales.
 */
export function detectKeySignature(events: PracticeEvent[]): KeySignatureInfo {
  const counts = new Array<number>(12).fill(0);
  let total = 0;

  for (const ev of events) {
    for (const n of ev.notes) {
      counts[((n.midi % 12) + 12) % 12]++;
      total++;
    }
  }

  let bestFifths = 0;
  if (total > 0) {
    let bestScore = -Infinity;
    for (let f = -6; f <= 6; f++) {
      const scale = keyPitchClasses(f);
      let inScale = 0;
      for (let pc = 0; pc < 12; pc++) {
        if (scale.has(pc)) inScale += counts[pc];
      }
      // Small penalty for very remote keys breaks exact enharmonic ties naturally
      const score = inScale / total - Math.abs(f) * 0.008;
      if (score > bestScore) {
        bestScore = score;
        bestFifths = f;
      }
    }
  }

  const preference: AccidentalPreference = bestFifths < 0 ? 'flat' : 'sharp';
  const alteredLetters = new Map<number, 'sharp' | 'flat'>();
  const count = Math.abs(bestFifths);

  if (bestFifths < 0) {
    for (let i = 0; i < count; i++) {
      alteredLetters.set(FLAT_ORDER_LETTERS[i], 'flat');
    }
  } else if (bestFifths > 0) {
    for (let i = 0; i < count; i++) {
      alteredLetters.set(SHARP_ORDER_LETTERS[i], 'sharp');
    }
  }

  return {
    fifths: bestFifths,
    preference,
    label: KEY_LABELS[bestFifths] ?? '',
    alteredLetters,
    trebleSteps: bestFifths < 0 ? TREBLE_FLAT_STEPS.slice(0, count) : TREBLE_SHARP_STEPS.slice(0, count),
    bassSteps: bestFifths < 0 ? BASS_FLAT_STEPS.slice(0, count) : BASS_SHARP_STEPS.slice(0, count),
  };
}

export function detectAccidentalPreference(events: PracticeEvent[]): AccidentalPreference {
  return detectKeySignature(events).preference;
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
 * Maps a MIDI note onto the staff while respecting the active key signature:
 * - In-key notes omit redundant `♭` / `♯` accidentals.
 * - Natural notes on an altered letter show `♮` (`'natural'`).
 * - Out-of-key accidentals show `♯` or `♭`.
 */
export function midiToKeyAwareStaffNote(
  midi: number,
  keySig: KeySignatureInfo
): KeyAwareStaffNote {
  const base = midiToStaffNote(midi, keySig.preference);
  const letterIndex = ((base.diatonicStep % 7) + 7) % 7;
  const keyAcc = keySig.alteredLetters.get(letterIndex) ?? null;

  let displayAccidental: DisplayAccidental = null;
  if (base.accidental === keyAcc) {
    displayAccidental = null;
  } else if (base.accidental === null && keyAcc !== null) {
    displayAccidental = 'natural';
  } else {
    displayAccidental = base.accidental;
  }

  return {
    ...base,
    displayAccidental,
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

export function durationToNoteType(durationSec: number): NoteType {
  if (durationSec >= 1.4) return 'whole';
  if (durationSec >= 0.7) return 'half';
  if (durationSec >= 0.28) return 'quarter';
  return 'eighth';
}

/**
 * Groups consecutive eighth-note slots into beamed groups (length 2..4) for real
 * sheet-music readability. Breaks groups at barlines or time gaps > 0.48s.
 */
export function computeBeamGroups(
  items: Array<{
    slotIdx: number;
    time: number;
    noteType: NoteType;
    hasNotes: boolean;
    barBefore: boolean;
  }>,
  maxGroupSize = 4,
  maxGapSec = 0.48
): BeamGroup[] {
  const groups: BeamGroup[] = [];
  let current: number[] = [];
  let prevTime = -Infinity;

  const flush = () => {
    if (current.length >= 2) {
      groups.push({
        startSlot: current[0],
        endSlot: current[current.length - 1],
        slots: [...current],
      });
    }
    current = [];
  };

  for (const item of items) {
    if (!item.hasNotes || item.noteType !== 'eighth') {
      flush();
      prevTime = item.time;
      continue;
    }

    const brokeByBar = item.barBefore && current.length > 0;
    const brokeByGap = current.length > 0 && item.time - prevTime > maxGapSec;
    const brokeByLen = current.length >= maxGroupSize;

    if (brokeByBar || brokeByGap || brokeByLen) {
      flush();
    }

    current.push(item.slotIdx);
    prevTime = item.time;
  }

  flush();
  return groups;
}
