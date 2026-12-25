import { describe, expect, it } from 'vitest';
import dreamlandSong from '../../../public/songs/Dreamland_-_Robert_Gromotka_Piano_Synthesia_Tutorial_.pianowait.json';
import type { PracticeEvent } from '../../types';
import {
  computeBeamGroups,
  computeLedgerLineSteps,
  computeNoteheadOffsets,
  detectAccidentalPreference,
  detectKeySignature,
  durationToNoteType,
  midiToKeyAwareStaffNote,
  midiToStaffNote,
} from '../notation';

describe('sheet music notation helpers', () => {
  it('detects flat key signature for Dreamland (2 flats: Bb / Gm)', () => {
    const events = dreamlandSong.events as PracticeEvent[];
    const pref = detectAccidentalPreference(events);
    expect(pref).toBe('flat');

    const keySig = detectKeySignature(events);
    expect(keySig.fifths).toBe(-2);
    expect(keySig.trebleSteps).toHaveLength(2);
    expect(keySig.bassSteps).toHaveLength(2);

    const bb3 = midiToStaffNote(58, 'flat');
    expect(bb3.label).toBe('B♭3');
    expect(bb3.accidental).toBe('flat');

    // In 2-flat key signature, Bb and Eb omit redundant flat signs; natural B shows ♮
    expect(midiToKeyAwareStaffNote(58, keySig).displayAccidental).toBeNull();
    expect(midiToKeyAwareStaffNote(63, keySig).displayAccidental).toBeNull();
    expect(midiToKeyAwareStaffNote(59, keySig).displayAccidental).toBe('natural');
    // Out-of-key sharp/flat still displays cleanly
    expect(midiToKeyAwareStaffNote(66, keySig).displayAccidental).toBe('flat');
  });

  it('places Middle C (MIDI 60) with a ledger line on both treble and bass clefs', () => {
    const c4 = midiToStaffNote(60, 'sharp');
    expect(c4.diatonicStep).toBe(28);
    expect(computeLedgerLineSteps(c4.diatonicStep, 'treble')).toEqual([28]);
    expect(computeLedgerLineSteps(c4.diatonicStep, 'bass')).toEqual([28]);

    // Inside staff requires no ledger lines
    expect(computeLedgerLineSteps(34, 'treble')).toEqual([]);
    expect(computeLedgerLineSteps(22, 'bass')).toEqual([]);
  });

  it('offsets adjacent seconds so noteheads never overlap and classifies durations', () => {
    expect(computeNoteheadOffsets([28, 29, 31])).toEqual([0, 1, 0]);
    expect(computeNoteheadOffsets([28, 29, 30])).toEqual([0, 1, 0]);

    expect(durationToNoteType(1.6)).toBe('whole');
    expect(durationToNoteType(0.9)).toBe('half');
    expect(durationToNoteType(0.4)).toBe('quarter');
    expect(durationToNoteType(0.16)).toBe('eighth');
  });

  it('groups consecutive eighth notes into beamed groups and breaks at barlines or gaps', () => {
    const groups = computeBeamGroups([
      { slotIdx: 0, time: 0.0, noteType: 'eighth', hasNotes: true, barBefore: false },
      { slotIdx: 1, time: 0.2, noteType: 'eighth', hasNotes: true, barBefore: false },
      { slotIdx: 2, time: 0.4, noteType: 'eighth', hasNotes: true, barBefore: false },
      { slotIdx: 3, time: 0.6, noteType: 'eighth', hasNotes: true, barBefore: true }, // barline breaks
      { slotIdx: 4, time: 0.8, noteType: 'eighth', hasNotes: true, barBefore: false },
      { slotIdx: 5, time: 1.8, noteType: 'eighth', hasNotes: true, barBefore: false }, // gap breaks
      { slotIdx: 6, time: 2.0, noteType: 'quarter', hasNotes: true, barBefore: false },
    ]);

    expect(groups).toEqual([
      { startSlot: 0, endSlot: 2, slots: [0, 1, 2] },
      { startSlot: 3, endSlot: 4, slots: [3, 4] },
    ]);
  });
});
