import { describe, expect, it } from 'vitest';
import dreamlandSong from '../../../public/songs/Dreamland_-_Robert_Gromotka_Piano_Synthesia_Tutorial_.pianowait.json';
import type { PracticeEvent } from '../../types';
import { assignHandsErgonomically, makeNoteAnchorKey } from '../handAssigner';

describe('ergonomic handAssigner', () => {
  it('keeps Dreamland compact chords (G3+Bb3+D4 and G3+Bb3+Eb4) in the left hand while RH holds melody', () => {
    const events = dreamlandSong.events as PracticeEvent[];
    const assigned = assignHandsErgonomically(events, { recolorMonochrome: true });

    // Event 1: [55 (G3), 58 (Bb3), 62 (D4), 70 (Bb4)] -> G3+Bb3+D4 in left, Bb4 in right
    const ev1 = assigned[1];
    expect(ev1.notes.find((n) => n.midi === 55)?.hand).toBe('left');
    expect(ev1.notes.find((n) => n.midi === 58)?.hand).toBe('left');
    expect(ev1.notes.find((n) => n.midi === 62)?.hand).toBe('left');
    expect(ev1.notes.find((n) => n.midi === 70)?.hand).toBe('right');

    // Event 8: RH plays sustained G4 (67, duration 1.24s) while LH plays Eb2 (39)
    const ev8 = assigned[8];
    expect(ev8.notes.find((n) => n.midi === 39)?.hand).toBe('left');
    expect(ev8.notes.find((n) => n.midi === 67)?.hand).toBe('right');

    // Event 9 & 10: [55 (G3), 58 (Bb3), 63 (Eb4)] while RH is holding G4 -> ALL in left hand!
    for (const idx of [9, 10]) {
      const ev = assigned[idx];
      expect(ev.notes.map((n) => n.midi)).toEqual([55, 58, 63]);
      expect(ev.notes.every((n) => n.hand === 'left')).toBe(true);
    }

    // Recoloring assigns distinct left (violet) and right (cyan) colors
    expect(assigned[9].notes[0].color).toBe('#a78bfa');
    expect(assigned[8].notes.find((n) => n.midi === 67)?.color).toBe('#38bdf8');
  });

  it('always obeys manual anchors and shifts learned split pitch for surrounding notes', () => {
    const sampleEvents: PracticeEvent[] = [
      {
        id: 0,
        time: 0.0,
        notes: [
          { midi: 60, time: 0.0, duration: 0.4, hand: 'right', color: '#458768' },
          { midi: 64, time: 0.0, duration: 0.4, hand: 'right', color: '#458768' },
        ],
      },
      {
        id: 1,
        time: 0.5,
        notes: [
          { midi: 65, time: 0.5, duration: 0.4, hand: 'right', color: '#458768' },
        ],
      },
      {
        id: 2,
        time: 1.0,
        notes: [
          { midi: 64, time: 1.0, duration: 0.4, hand: 'right', color: '#458768' },
          { midi: 76, time: 1.0, duration: 0.4, hand: 'right', color: '#458768' },
        ],
      },
    ];

    // Pin MIDI 65 in event 1 as LEFT and MIDI 76 in event 2 as RIGHT
    const anchors = new Map<string, 'left' | 'right'>([
      [makeNoteAnchorKey(1, 65), 'left'],
      [makeNoteAnchorKey(2, 76), 'right'],
    ]);

    const result = assignHandsErgonomically(sampleEvents, { anchors, recolorMonochrome: true });
    expect(result[1].notes[0].hand).toBe('left');
    expect(result[2].notes.find((n) => n.midi === 76)?.hand).toBe('right');
    // Learned split pitch shifted up between 65 and 76 -> C4+E4 in event 0 cleanly assigned to left hand
    expect(result[0].notes.every((n) => n.hand === 'left')).toBe(true);
  });
});
