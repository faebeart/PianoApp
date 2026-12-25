import type { HandFilter, PracticeEvent } from '../types';

export function filterEventsByHand(
  events: PracticeEvent[],
  handFilter: HandFilter
): PracticeEvent[] {
  if (handFilter === 'both') {
    return events.map((ev, idx) => ({ ...ev, id: idx }));
  }

  const filtered: PracticeEvent[] = [];
  for (const ev of events) {
    const notes = ev.notes.filter((n) => n.hand === handFilter);
    if (notes.length > 0) {
      filtered.push({
        id: filtered.length,
        time: ev.time,
        notes,
      });
    }
  }
  return filtered;
}

export function computeStepBackTarget(
  events: PracticeEvent[],
  currentIndex: number,
  stepCount: number,
  leadInSec = 0.6
): { nextIndex: number; seekTime: number } {
  if (events.length === 0) {
    return { nextIndex: 0, seekTime: 0 };
  }

  const safeCurrent = Math.max(0, Math.min(events.length - 1, currentIndex));
  const safeSteps = Math.max(1, Math.round(stepCount));
  const nextIndex = Math.max(0, safeCurrent - safeSteps);
  const seekTime = Math.max(0, events[nextIndex].time - leadInSec);

  return { nextIndex, seekTime };
}

export function findEventIndexForTime(events: PracticeEvent[], timeSec: number): number {
  if (events.length === 0) return 0;

  const threshold = timeSec - 0.05;
  let low = 0;
  let high = events.length - 1;
  let answer = events.length;

  while (low <= high) {
    const mid = (low + high) >> 1;
    if (events[mid].time >= threshold) {
      answer = mid;
      high = mid - 1;
    } else {
      low = mid + 1;
    }
  }

  return answer;
}

export function shouldPauseForEvent(
  currentTime: number,
  targetEvent: PracticeEvent | undefined,
  leadSec = 0.025
): boolean {
  if (!targetEvent) return false;
  return currentTime >= targetEvent.time - leadSec;
}
