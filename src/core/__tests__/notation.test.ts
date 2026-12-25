import { describe, expect, it } from 'vitest';
import dreamlandSong from '../../../public/songs/Dreamland_-_Robert_Gromotka_Piano_Synthesia_Tutorial_.pianowait.json';
import type { PracticeEvent } from '../../types';
import {
  computeLedgerLineSteps,
  computeNoteheadOffsets,
  detectAccidentalPreference,
  durationToNoteType,
  midiToStaffNote,
} from '../notation';

describe('sheet music notation helpers', () => {
  it('detects flat spelling preference for Dreamland (G minor / Bb / Eb)', () => {
    const pref = detectAccidentalPreference(dreamlandSong.events as PracticeEvent[]);
    expect(pref).toBe('flat');

    const bb3 = midiToStaffNote(58, 'flat');
    expect(bb3.label).toBe('B♭3');
    expect(bb3.accidental).toBe('flat');

    const eb4 = midiToStaffNote(63, 'flat');
    expect(eb4.label).toBe('E♭4');
    expect(eb4.accidental).toBe('flat');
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
});
