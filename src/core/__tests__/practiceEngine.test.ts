import { describe, expect, it } from 'vitest';
import type { PracticeEvent } from '../../types';
import {
  computeStepBackTarget,
  filterEventsByHand,
  findEventIndexForTime,
  shouldPauseForEvent,
} from '../practiceEngine';

const sampleEvents: PracticeEvent[] = Array.from({ length: 15 }, (_, i) => ({
  id: i,
  time: i * 1.0 + 0.5,
  notes: [
    {
      midi: i % 2 === 0 ? 48 : 64,
      time: i * 1.0 + 0.5,
      duration: 0.5,
      hand: i % 2 === 0 ? 'left' : 'right',
      color: i % 2 === 0 ? '#a78bfa' : '#38bdf8',
    },
  ],
}));

describe('practiceEngine', () => {
  it('rewinds 10 steps with lead-in and clamps safely to 0', () => {
    const t1 = computeStepBackTarget(sampleEvents, 12, 10, 0.6);
    expect(t1.nextIndex).toBe(2);
    expect(t1.seekTime).toBeCloseTo(sampleEvents[2].time - 0.6, 5);

    const t2 = computeStepBackTarget(sampleEvents, 4, 10, 0.6);
    expect(t2.nextIndex).toBe(0);
    expect(t2.seekTime).toBe(0);
  });

  it('filters events cleanly by hand and re-indexes sequentially', () => {
    const rightOnly = filterEventsByHand(sampleEvents, 'right');
    expect(rightOnly).toHaveLength(7);
    expect(rightOnly.every((e) => e.notes.every((n) => n.hand === 'right'))).toBe(true);
    expect(rightOnly.map((e) => e.id)).toEqual([0, 1, 2, 3, 4, 5, 6]);

    const leftOnly = filterEventsByHand(sampleEvents, 'left');
    expect(leftOnly).toHaveLength(8);
  });

  it('finds correct event index for seek time and pause trigger', () => {
    expect(findEventIndexForTime(sampleEvents, 2.4)).toBe(2);
    expect(shouldPauseForEvent(sampleEvents[2].time - 0.01, sampleEvents[2])).toBe(true);
    expect(shouldPauseForEvent(sampleEvents[2].time - 0.2, sampleEvents[2])).toBe(false);
  });
});
