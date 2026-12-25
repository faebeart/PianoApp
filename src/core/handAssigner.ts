import type { DetectedNote, PracticeEvent, SongData } from '../types';

export const HAND_COLORS = {
  left: '#a78bfa', // violet
  right: '#38bdf8', // cyan
} as const;

export function makeNoteAnchorKey(eventId: number, midi: number): string {
  return `${eventId}:${midi}`;
}

export interface HandAssignOptions {
  /** Hard user-pinned constraints keyed by `eventId:midi`. */
  anchors?: Map<string, 'left' | 'right'>;
  /** Soft hints from color clustering (e.g. Synthesia two-color tutorials) keyed by `eventId:midi`. */
  colorHints?: Map<string, 'left' | 'right'>;
  /** When true, recolors note bars to distinct left/right palette colors (violet/cyan). */
  recolorMonochrome?: boolean;
}

interface BeamState {
  leftCenter: number;
  rightCenter: number;
  lastLeftTime: number;
  lastRightTime: number;
  activeLeftEnd: number;
  activeLeftPitch: number;
  activeRightEnd: number;
  activeRightPitch: number;
  cost: number;
  prevIdx: number;
  hands: Array<'left' | 'right'>;
}

const BEAM_WIDTH = 16;

function parseHexRgb(hex: string): [number, number, number] | null {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex.trim());
  if (!m) return null;
  return [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)];
}

function rgbDist(a: [number, number, number], b: [number, number, number]): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function learnFromAnchors(
  events: PracticeEvent[],
  anchors?: Map<string, 'left' | 'right'>,
  externalColorHints?: Map<string, 'left' | 'right'>
): { splitPitch: number; colorHints: Map<string, 'left' | 'right'> } {
  const colorHints = new Map<string, 'left' | 'right'>(externalColorHints);
  if (!anchors || anchors.size === 0) {
    return { splitPitch: 60, colorHints };
  }

  const leftMidis: number[] = [];
  const rightMidis: number[] = [];
  const leftRgbs: Array<[number, number, number]> = [];
  const rightRgbs: Array<[number, number, number]> = [];

  for (const ev of events) {
    for (const n of ev.notes) {
      const pinned = anchors.get(makeNoteAnchorKey(ev.id, n.midi));
      if (!pinned) continue;
      const rgb = parseHexRgb(n.color);
      if (pinned === 'left') {
        leftMidis.push(n.midi);
        if (rgb) leftRgbs.push(rgb);
      } else {
        rightMidis.push(n.midi);
        if (rgb) rightRgbs.push(rgb);
      }
    }
  }

  let splitPitch = 60;
  if (leftMidis.length > 0 && rightMidis.length > 0) {
    const maxLeft = Math.max(...leftMidis);
    const minRight = Math.min(...rightMidis);
    splitPitch = Math.round((maxLeft + minRight) / 2);
  } else if (leftMidis.length > 0) {
    const maxLeft = Math.max(...leftMidis);
    if (maxLeft >= 58) {
      splitPitch = maxLeft + 2;
    }
  } else if (rightMidis.length > 0) {
    const minRight = Math.min(...rightMidis);
    if (minRight <= 62) {
      splitPitch = minRight - 2;
    }
  }
  splitPitch = Math.max(48, Math.min(72, splitPitch));

  // If user anchors also show distinct colors, infer soft color hints across the whole piece.
  if (leftRgbs.length > 0 && rightRgbs.length > 0) {
    const mean = (arr: Array<[number, number, number]>): [number, number, number] => [
      arr.reduce((s, c) => s + c[0], 0) / arr.length,
      arr.reduce((s, c) => s + c[1], 0) / arr.length,
      arr.reduce((s, c) => s + c[2], 0) / arr.length,
    ];
    const meanL = mean(leftRgbs);
    const meanR = mean(rightRgbs);
    if (rgbDist(meanL, meanR) >= 32) {
      for (const ev of events) {
        for (const n of ev.notes) {
          const key = makeNoteAnchorKey(ev.id, n.midi);
          if (colorHints.has(key)) continue;
          const rgb = parseHexRgb(n.color);
          if (!rgb) continue;
          const dL = rgbDist(rgb, meanL);
          const dR = rgbDist(rgb, meanR);
          if (Math.abs(dL - dR) >= 14) {
            colorHints.set(key, dL < dR ? 'left' : 'right');
          }
        }
      }
    }
  }

  return { splitPitch, colorHints };
}

function handSpanPenalty(midis: number[]): number {
  if (midis.length <= 1) return 0;
  const span = midis[midis.length - 1] - midis[0];
  if (span <= 9) return 0;
  if (span <= 12) return (span - 9) * 2.5;
  return 10 + (span - 12) * 14;
}

function average(nums: number[]): number {
  return nums.reduce((s, v) => s + v, 0) / nums.length;
}

function generateCandidatesForEvent(
  ev: PracticeEvent,
  notes: DetectedNote[],
  anchors: Map<string, 'left' | 'right'> | undefined,
  prev: BeamState,
  splitPitch: number
): Array<Array<'left' | 'right'>> {
  const k = notes.length;
  const pinned: Array<'left' | 'right' | null> = notes.map((n) =>
    anchors ? (anchors.get(makeNoteAnchorKey(ev.id, n.midi)) ?? null) : null
  );

  const candidates: Array<Array<'left' | 'right'>> = [];

  // Standard monotonic splits: indices [0..s-1] => left, [s..k-1] => right
  for (let s = 0; s <= k; s++) {
    let valid = true;
    const hands = new Array<'left' | 'right'>(k);
    for (let i = 0; i < k; i++) {
      const h: 'left' | 'right' = i < s ? 'left' : 'right';
      if (pinned[i] !== null && pinned[i] !== h) {
        valid = false;
        break;
      }
      hands[i] = h;
    }
    if (valid) {
      candidates.push(hands);
    }
  }

  // Fallback when user anchors cross non-monotonically (e.g. left pinned above right)
  if (candidates.length === 0) {
    const fallback = notes.map((n, i) => {
      if (pinned[i] !== null) return pinned[i]!;
      const dL = Math.abs(n.midi - prev.leftCenter);
      const dR = Math.abs(n.midi - prev.rightCenter);
      if (Math.abs(dL - dR) > 3) return dL < dR ? 'left' : 'right';
      return n.midi < splitPitch ? 'left' : 'right';
    });
    candidates.push(fallback);
  }

  return candidates;
}

/**
 * Ergonomic piano left/right hand assignment using beam-search dynamic programming.
 * Considers hand span, compact-chord cohesion, sustained-note hand occupancy,
 * smooth hand trajectories, soft color hints, and hard user-pinned anchors.
 */
export function assignHandsErgonomically(
  events: PracticeEvent[],
  options: HandAssignOptions = {}
): PracticeEvent[] {
  if (events.length === 0) return [];

  const { anchors, recolorMonochrome = false } = options;
  const { splitPitch, colorHints } = learnFromAnchors(events, anchors, options.colorHints);

  const layers: BeamState[][] = [];
  let beam: BeamState[] = [
    {
      leftCenter: Math.min(54, splitPitch - 9),
      rightCenter: Math.max(66, splitPitch + 7),
      lastLeftTime: -10,
      lastRightTime: -10,
      activeLeftEnd: -10,
      activeLeftPitch: 48,
      activeRightEnd: -10,
      activeRightPitch: 68,
      cost: 0,
      prevIdx: -1,
      hands: [],
    },
  ];

  for (let evIdx = 0; evIdx < events.length; evIdx++) {
    const ev = events[evIdx];
    const sortedNotes = [...ev.notes].sort((a, b) => a.midi - b.midi);
    const k = sortedNotes.length;
    const minMidi = sortedNotes[0].midi;
    const maxMidi = sortedNotes[k - 1].midi;
    const totalSpan = maxMidi - minMidi;

    const nextMap = new Map<string, BeamState>();

    for (let prevIdx = 0; prevIdx < beam.length; prevIdx++) {
      const prev = beam[prevIdx];
      const rightSustained = prev.activeRightEnd > ev.time + 0.04;
      const leftSustained = prev.activeLeftEnd > ev.time + 0.04;
      const candidates = generateCandidatesForEvent(ev, sortedNotes, anchors, prev, splitPitch);

      for (const hands of candidates) {
        const leftMidis: number[] = [];
        const rightMidis: number[] = [];
        let maxLeftEnd = prev.activeLeftEnd;
        let maxLeftPitch = prev.activeLeftPitch;
        let maxRightEnd = prev.activeRightEnd;
        let maxRightPitch = prev.activeRightPitch;

        for (let i = 0; i < k; i++) {
          const n = sortedNotes[i];
          if (hands[i] === 'left') {
            leftMidis.push(n.midi);
          } else {
            rightMidis.push(n.midi);
          }
        }

        let stepCost = 0;

        // 1. Hand span ergonomics
        stepCost += handSpanPenalty(leftMidis);
        stepCost += handSpanPenalty(rightMidis);

        // 2. Chord cohesion vs inter-hand separation
        if (leftMidis.length > 0 && rightMidis.length > 0) {
          const gap = rightMidis[0] - leftMidis[leftMidis.length - 1];
          if (gap <= 2) stepCost += 8;
          else if (gap >= 7) stepCost -= 2.5;
        } else if (k >= 2 && totalSpan <= 9) {
          // Strongly prefer keeping a compact chord in one single hand
          stepCost -= 3.2;
        }

        // 3. Sustained-hand occupancy awareness (e.g. Dreamland RH holds G4 while LH plays G3+Bb3+Eb4)
        if (rightSustained && rightMidis.length > 0) {
          const maxRightNew = rightMidis[rightMidis.length - 1];
          const minRightNew = rightMidis[0];
          if (prev.activeRightPitch >= maxRightNew && prev.activeRightPitch - minRightNew > 9) {
            stepCost += 12;
          } else if (Math.abs(prev.activeRightPitch - average(rightMidis)) > 12) {
            stepCost += 10;
          }
        }
        if (leftSustained && leftMidis.length > 0) {
          const maxLeftNew = leftMidis[leftMidis.length - 1];
          if (maxLeftNew - prev.activeLeftPitch > 9) {
            stepCost += 12;
          } else if (Math.abs(prev.activeLeftPitch - average(leftMidis)) > 12) {
            stepCost += 10;
          }
        }

        // 4. Pitch prior around learned splitPitch + extreme register guards
        for (let i = 0; i < k; i++) {
          const m = sortedNotes[i].midi;
          const h = hands[i];
          if (h === 'left' && m > splitPitch) {
            stepCost += 0.55 * (m - splitPitch);
          } else if (h === 'right' && m < splitPitch) {
            stepCost += 0.55 * (splitPitch - m);
          }
          if (h === 'right' && m <= 45) stepCost += 12;
          if (h === 'left' && m >= 76) stepCost += 12;

          // 5. Soft color hint penalty
          const hint = colorHints.get(makeNoteAnchorKey(ev.id, m));
          if (hint && hint !== h) {
            stepCost += 9;
          }
        }

        // 6. Smooth hand motion
        let newLeftCenter = prev.leftCenter;
        let newRightCenter = prev.rightCenter;
        let newLastLeftTime = prev.lastLeftTime;
        let newLastRightTime = prev.lastRightTime;

        if (leftMidis.length > 0) {
          newLeftCenter = average(leftMidis);
          const dtL = Math.max(0, ev.time - prev.lastLeftTime);
          if (prev.lastLeftTime >= 0) {
            stepCost += 0.28 * Math.abs(newLeftCenter - prev.leftCenter) * Math.exp(-dtL / 2.2);
          }
          newLastLeftTime = ev.time;
          // Update sustained tracking using longest left note
          let bestEnd = -10;
          let bestPitch = newLeftCenter;
          for (let i = 0; i < k; i++) {
            if (hands[i] === 'left') {
              const end = ev.time + sortedNotes[i].duration;
              if (end > bestEnd) {
                bestEnd = end;
                bestPitch = sortedNotes[i].midi;
              }
            }
          }
          if (bestEnd >= maxLeftEnd - 0.05) {
            maxLeftEnd = bestEnd;
            maxLeftPitch = bestPitch;
          }
        }

        if (rightMidis.length > 0) {
          newRightCenter = average(rightMidis);
          const dtR = Math.max(0, ev.time - prev.lastRightTime);
          if (prev.lastRightTime >= 0) {
            stepCost += 0.28 * Math.abs(newRightCenter - prev.rightCenter) * Math.exp(-dtR / 2.2);
          }
          newLastRightTime = ev.time;
          let bestEnd = -10;
          let bestPitch = newRightCenter;
          for (let i = 0; i < k; i++) {
            if (hands[i] === 'right') {
              const end = ev.time + sortedNotes[i].duration;
              if (end > bestEnd) {
                bestEnd = end;
                bestPitch = sortedNotes[i].midi;
              }
            }
          }
          if (bestEnd >= maxRightEnd - 0.05) {
            maxRightEnd = bestEnd;
            maxRightPitch = bestPitch;
          }
        }

        // Penalize crossed hands
        if (newLeftCenter > newRightCenter) {
          stepCost += 14 + (newLeftCenter - newRightCenter) * 1.5;
        }

        const totalCost = prev.cost + stepCost;
        // Deduplicate beam states with very similar quantized hand positions + active flags
        const stateKey = [
          Math.round(newLeftCenter / 3),
          Math.round(newRightCenter / 3),
          maxLeftEnd > ev.time + 0.15 ? 1 : 0,
          maxRightEnd > ev.time + 0.15 ? 1 : 0,
        ].join('|');

        const existing = nextMap.get(stateKey);
        if (!existing || totalCost < existing.cost) {
          nextMap.set(stateKey, {
            leftCenter: newLeftCenter,
            rightCenter: newRightCenter,
            lastLeftTime: newLastLeftTime,
            lastRightTime: newLastRightTime,
            activeLeftEnd: maxLeftEnd,
            activeLeftPitch: maxLeftPitch,
            activeRightEnd: maxRightEnd,
            activeRightPitch: maxRightPitch,
            cost: totalCost,
            prevIdx,
            hands,
          });
        }
      }
    }

    const nextBeam = Array.from(nextMap.values())
      .sort((a, b) => a.cost - b.cost)
      .slice(0, BEAM_WIDTH);

    layers.push(nextBeam);
    beam = nextBeam;
  }

  // Backtrack optimal hand assignment path
  const assignedHands: Array<Array<'left' | 'right'>> = new Array(events.length);
  let bestIdx = 0;
  for (let i = events.length - 1; i >= 0; i--) {
    const state = layers[i][bestIdx];
    assignedHands[i] = state.hands;
    bestIdx = state.prevIdx;
  }

  return events.map((ev, evIdx) => {
    const sortedNotes = [...ev.notes].sort((a, b) => a.midi - b.midi);
    const hands = assignedHands[evIdx];
    return {
      ...ev,
      notes: sortedNotes.map((n, noteIdx) => {
        const hand = hands[noteIdx] ?? n.hand;
        return {
          ...n,
          hand,
          color: recolorMonochrome ? HAND_COLORS[hand] : n.color,
        };
      }),
    };
  });
}

export function applyHandsToSong(
  song: SongData,
  anchors?: Map<string, 'left' | 'right'>,
  recolorMonochrome = true
): SongData {
  return {
    ...song,
    events: assignHandsErgonomically(song.events, { anchors, recolorMonochrome }),
  };
}
