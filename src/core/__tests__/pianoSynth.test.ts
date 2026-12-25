import { describe, expect, it } from 'vitest';
import type { PracticeEvent } from '../../types';
import { collectNotesToTrigger } from '../pianoSynth';

const events: PracticeEvent[] = [
  {
    id: 0,
    time: 0.0,
    notes: [{ midi: 60, time: 0.0, duration: 0.4, hand: 'right', color: '#38bdf8' }],
  },
  {
    id: 1,
    time: 0.5,
    notes: [
      { midi: 48, time: 0.5, duration: 0.8, hand: 'left', color: '#a78bfa' },
      { midi: 64, time: 0.52, duration: 0.4, hand: 'right', color: '#38bdf8' },
    ],
  },
  {
    id: 2,
    time: 1.0,
    notes: [{ midi: 67, time: 1.0, duration: 0.5, hand: 'right', color: '#38bdf8' }],
  },
];

describe('pianoSynth collectNotesToTrigger', () => {
  it('triggers notes at t=0 and inside (prevTime, currTime] without double-firing', () => {
    expect(collectNotesToTrigger(events, 0, 0.02).map((n) => n.midi)).toEqual([60]);
    expect(collectNotesToTrigger(events, 0.02, 0.04)).toEqual([]);
    expect(collectNotesToTrigger(events, 0.48, 0.55).map((n) => n.midi)).toEqual([48, 64]);
    expect(collectNotesToTrigger(events, 0.55, 0.6)).toEqual([]);
    expect(collectNotesToTrigger(events, 0.99, 1.01).map((n) => n.midi)).toEqual([67]);
  });

  it('returns empty array on backward seeks or large forward jumps', () => {
    expect(collectNotesToTrigger(events, 1.1, 0.4)).toEqual([]);
    expect(collectNotesToTrigger(events, 0.0, 1.2)).toEqual([]);
  });
});
