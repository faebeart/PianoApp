import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { DetectedNote, HandFilter, PracticeEvent } from '../types';
import {
  computeBeamGroups,
  computeLedgerLineSteps,
  computeNoteheadOffsets,
  detectKeySignature,
  durationToNoteType,
  midiToKeyAwareStaffNote,
  type KeySignatureInfo,
  type NoteType,
} from '../core/notation';

interface SheetMusicStripProps {
  events: PracticeEvent[];
  currentIndex: number;
  isWaiting: boolean;
  matchedMidis: Set<number>;
  handFilter: HandFilter;
  onSelectEvent?: (index: number) => void;
}

const STEP_PX = 4.6; // half-line spacing
const TREBLE_TOP_Y = 24; // F5 (diatonicStep 38) -> bottom line E4 (30) at y = 60.8
const BASS_TOP_Y = 98;   // A3 (diatonicStep 26) -> 37.2 px clear gap between staves!
const VIEW_HEIGHT = 152;
const BRACE_X = 14;
const CLEF_X = 22;
const KEYSIG_START_X = 50;
const KEYSIG_SPACING = 8.5;
const SLOT_WIDTH = 52;
const VISIBLE_BEFORE = 1;

function yForStep(step: number, clef: 'treble' | 'bass'): number {
  if (clef === 'treble') {
    return TREBLE_TOP_Y + (38 - step) * STEP_PX;
  }
  return BASS_TOP_Y + (26 - step) * STEP_PX;
}

interface PreparedSlotGroup {
  slotIdx: number;
  absIdx: number;
  time: number;
  cx: number;
  isCurrent: boolean;
  isPast: boolean;
  barBefore: boolean;
  hasNotes: boolean;
  noteType: NoteType;
  stemUp: boolean;
  stemX: number;
  stemStartY: number;
  stemTipY: number;
  positioned: Array<{ note: DetectedNote; pos: ReturnType<typeof midiToKeyAwareStaffNote> }>;
  offsets: number[];
  ledgerSteps: number[];
  color: string;
}

function prepareGroup(
  notes: DetectedNote[],
  clef: 'treble' | 'bass',
  slotIdx: number,
  absIdx: number,
  time: number,
  cx: number,
  keySig: KeySignatureInfo,
  isCurrent: boolean,
  isPast: boolean,
  barBefore: boolean,
  isWaiting: boolean,
  dimmed: boolean
): PreparedSlotGroup {
  if (notes.length === 0) {
    return {
      slotIdx,
      absIdx,
      time,
      cx,
      isCurrent,
      isPast,
      barBefore,
      hasNotes: false,
      noteType: 'quarter',
      stemUp: true,
      stemX: cx,
      stemStartY: 0,
      stemTipY: 0,
      positioned: [],
      offsets: [],
      ledgerSteps: [],
      color: '#0f172a',
    };
  }

  const positioned = notes
    .map((n) => ({ note: n, pos: midiToKeyAwareStaffNote(n.midi, keySig) }))
    .sort((a, b) => a.pos.diatonicStep - b.pos.diatonicStep);

  const offsets = computeNoteheadOffsets(positioned.map((p) => p.pos.diatonicStep));
  const midStep = clef === 'treble' ? 34 : 22;
  const avgStep = positioned.reduce((s, p) => s + p.pos.diatonicStep, 0) / positioned.length;
  const stemUp = avgStep < midStep;
  const stemDir = stemUp ? -1 : 1;

  const minY = Math.min(...positioned.map((p) => yForStep(p.pos.diatonicStep, clef)));
  const maxY = Math.max(...positioned.map((p) => yForStep(p.pos.diatonicStep, clef)));

  const noteType = durationToNoteType(Math.max(...notes.map((n) => n.duration)));
  const stemX = stemUp ? cx + 5.2 : cx - 5.2;
  const stemStartY = stemUp ? maxY : minY;
  const stemTipY = (stemUp ? minY : maxY) + stemDir * 22;

  const ledgerSet = new Set<number>();
  for (const p of positioned) {
    for (const ls of computeLedgerLineSteps(p.pos.diatonicStep, clef)) {
      ledgerSet.add(ls);
    }
  }

  const baseColor = dimmed
    ? '#94a3b8'
    : isPast
      ? '#64748b'
      : clef === 'treble'
        ? '#0f172a'
        : '#312e81';

  return {
    slotIdx,
    absIdx,
    time,
    cx,
    isCurrent,
    isPast,
    barBefore,
    hasNotes: true,
    noteType,
    stemUp,
    stemX,
    stemStartY,
    stemTipY,
    positioned,
    offsets,
    ledgerSteps: Array.from(ledgerSet),
    color: isCurrent && isWaiting && !dimmed ? '#b45309' : baseColor,
  };
}

function renderClefLayer(
  groups: PreparedSlotGroup[],
  clef: 'treble' | 'bass',
  isWaiting: boolean,
  matchedMidis: Set<number>,
  dimmed: boolean
) {
  const beamGroups = computeBeamGroups(
    groups.map((g) => ({
      slotIdx: g.slotIdx,
      time: g.time,
      noteType: g.noteType,
      hasNotes: g.hasNotes,
      barBefore: g.barBefore,
    }))
  );

  const beamedSlots = new Set<number>();
  const stemTipOverride = new Map<number, number>();
  const beamLines: Array<{ key: string; x1: number; y1: number; x2: number; y2: number; color: string; opacity: number }> = [];

  for (const bg of beamGroups) {
    const members = bg.slots
      .map((s) => groups.find((g) => g.slotIdx === s))
      .filter((g): g is PreparedSlotGroup => Boolean(g && g.hasNotes));
    if (members.length < 2) continue;

    // Pick unified stem direction for the beamed group based on average tip direction
    const upVotes = members.filter((m) => m.stemUp).length;
    const groupStemUp = upVotes >= members.length / 2;
    const stemDir = groupStemUp ? -1 : 1;

    // Ensure every member uses the same stem X side & compute natural tips
    const rawTips = members.map((m) => {
      const ys = m.positioned.map((p) => yForStep(p.pos.diatonicStep, clef));
      const extremeY = groupStemUp ? Math.min(...ys) : Math.max(...ys);
      return { slotIdx: m.slotIdx, x: groupStemUp ? m.cx + 5.2 : m.cx - 5.2, tip: extremeY + stemDir * 22 };
    });

    const first = rawTips[0];
    const last = rawTips[rawTips.length - 1];
    // Mildly clamp beam slant so beams look crisp and musical
    let y1 = first.tip;
    let y2 = last.tip;
    const maxSlant = 10;
    if (y2 - y1 > maxSlant) y2 = y1 + maxSlant;
    else if (y1 - y2 > maxSlant) y1 = y2 + maxSlant;

    // Shift beam outward if any inner notehead would get too close to the beam
    for (const rt of rawTips) {
      const frac = last.x === first.x ? 0 : (rt.x - first.x) / (last.x - first.x);
      const lineY = y1 + (y2 - y1) * frac;
      const overshoot = groupStemUp ? lineY - rt.tip : rt.tip - lineY;
      if (overshoot > 0) {
        y1 += stemDir * overshoot;
        y2 += stemDir * overshoot;
      }
    }

    for (const rt of rawTips) {
      const frac = last.x === first.x ? 0 : (rt.x - first.x) / (last.x - first.x);
      const lineY = y1 + (y2 - y1) * frac;
      beamedSlots.add(rt.slotIdx);
      stemTipOverride.set(rt.slotIdx, lineY);
    }

    const hasCurrent = members.some((m) => m.isCurrent);
    const allPast = members.every((m) => m.isPast);
    beamLines.push({
      key: `beam-${clef}-${bg.startSlot}-${bg.endSlot}`,
      x1: first.x,
      y1,
      x2: last.x,
      y2,
      color: hasCurrent && isWaiting && !dimmed ? '#b45309' : clef === 'treble' ? '#0f172a' : '#312e81',
      opacity: dimmed ? 0.28 : allPast ? 0.45 : 1,
    });
  }

  return (
    <g>
      {groups.map((g) => {
        if (!g.hasNotes) return null;
        const isBeamed = beamedSlots.has(g.slotIdx);
        const isHollow = g.noteType === 'whole' || g.noteType === 'half';
        const showStem = g.noteType !== 'whole';
        const showFlag = g.noteType === 'eighth' && !isBeamed;
        const stemEndY = stemTipOverride.get(g.slotIdx) ?? g.stemTipY;

        return (
          <g key={`${clef}-${g.absIdx}`} opacity={dimmed ? 0.28 : g.isPast ? 0.45 : 1}>
            {/* Ledger lines */}
            {g.ledgerSteps.map((ls) => {
              const ly = yForStep(ls, clef);
              return (
                <line
                  key={`l-${ls}`}
                  x1={g.cx - 10}
                  x2={g.cx + 12}
                  y1={ly}
                  y2={ly}
                  stroke="#64748b"
                  strokeWidth={1}
                />
              );
            })}

            {/* Stem */}
            {showStem && (
              <line
                x1={g.stemX}
                x2={g.stemX}
                y1={g.stemStartY}
                y2={stemEndY}
                stroke={g.color}
                strokeWidth={1.35}
              />
            )}

            {/* Flag only for isolated unbeamed eighth notes */}
            {showFlag && (
              <path
                d={
                  g.stemUp
                    ? `M ${g.stemX} ${stemEndY} Q ${g.stemX + 9} ${stemEndY + 5} ${g.stemX + 5} ${stemEndY + 13}`
                    : `M ${g.stemX} ${stemEndY} Q ${g.stemX + 9} ${stemEndY - 5} ${g.stemX + 5} ${stemEndY - 13}`
                }
                fill="none"
                stroke={g.color}
                strokeWidth={1.45}
              />
            )}

            {/* Noteheads + Key-Aware Accidentals */}
            {g.positioned.map((p, idx) => {
              const ny = yForStep(p.pos.diatonicStep, clef);
              const nx = g.cx + g.offsets[idx] * 9.5;
              const matched = g.isCurrent && matchedMidis.has(p.note.midi);
              const noteColor = matched
                ? '#059669'
                : g.isCurrent && isWaiting && !dimmed
                  ? '#d97706'
                  : g.color;

              return (
                <g key={`${clef}-${p.note.midi}`}>
                  {p.pos.displayAccidental && (
                    <text
                      x={nx - 11}
                      y={ny + 3.8}
                      fontSize={12.5}
                      fontWeight={700}
                      fill={noteColor}
                      textAnchor="middle"
                    >
                      {p.pos.displayAccidental === 'flat'
                        ? '♭'
                        : p.pos.displayAccidental === 'sharp'
                          ? '♯'
                          : '♮'}
                    </text>
                  )}
                  <ellipse
                    cx={nx}
                    cy={ny}
                    rx={5.5}
                    ry={3.9}
                    transform={`rotate(-18 ${nx} ${ny})`}
                    fill={isHollow ? '#f8fafc' : noteColor}
                    stroke={noteColor}
                    strokeWidth={isHollow ? 1.8 : 1}
                  />
                </g>
              );
            })}
          </g>
        );
      })}

      {/* Connected Beams */}
      {beamLines.map((b) => (
        <line
          key={b.key}
          x1={b.x1 - 0.6}
          y1={b.y1}
          x2={b.x2 + 0.6}
          y2={b.y2}
          stroke={b.color}
          strokeWidth={3.2}
          strokeLinecap="butt"
          opacity={b.opacity}
        />
      ))}
    </g>
  );
}

/**
 * Full-width responsive Grand Staff (Treble + Bass clef) SVG strip.
 * Dynamically adapts to container width (no empty right margin), shows an auto-detected
 * key signature to eliminate accidental clutter, connects consecutive eighth notes with
 * slanted beams, and draws measure barlines.
 */
export const SheetMusicStrip: React.FC<SheetMusicStripProps> = ({
  events,
  currentIndex,
  isWaiting,
  matchedMidis,
  handFilter,
  onSelectEvent,
}) => {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [containerSize, setContainerSize] = useState({ width: 920, height: 132 });

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 40 && rect.height > 20) {
        setContainerSize({ width: rect.width, height: rect.height });
      }
    };
    update();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(update);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);

  const keySig = useMemo(() => detectKeySignature(events), [events]);

  // Dynamic 1:1 viewBox width fills 100% of container width cleanly on desktop and mobile!
  const aspectRatio = containerSize.width / Math.max(1, containerSize.height);
  const viewWidth = Math.max(420, Math.round(VIEW_HEIGHT * aspectRatio));

  const keySigWidth = Math.abs(keySig.fifths) * KEYSIG_SPACING;
  const clefMargin = KEYSIG_START_X + keySigWidth + 14;
  const usableWidth = Math.max(SLOT_WIDTH * 4, viewWidth - clefMargin - 14);
  const maxVisibleSlots = Math.max(5, Math.floor(usableWidth / SLOT_WIDTH));
  const slotWidth = usableWidth / maxVisibleSlots;

  const startIdx = Math.max(0, currentIndex - VISIBLE_BEFORE);
  const endIdx = Math.min(events.length, startIdx + maxVisibleSlots);
  const visibleEvents = events.slice(startIdx, endIdx);

  // Place subtle barlines roughly every ~2.6s when event gaps suggest measure boundaries
  const barBeforeMap = useMemo(() => {
    const map = new Map<number, boolean>();
    let measureStartTime = events[0]?.time ?? 0;
    for (let i = 1; i < events.length; i++) {
      const dt = events[i].time - measureStartTime;
      if (dt >= 2.4) {
        map.set(i, true);
        measureStartTime = events[i].time;
      }
    }
    return map;
  }, [events]);

  const trebleGroups: PreparedSlotGroup[] = [];
  const bassGroups: PreparedSlotGroup[] = [];

  visibleEvents.forEach((ev, offset) => {
    const absIdx = startIdx + offset;
    const cx = clefMargin + offset * slotWidth + slotWidth / 2;
    const isCurrent = absIdx === currentIndex;
    const isPast = absIdx < currentIndex;
    const barBefore = barBeforeMap.get(absIdx) ?? false;

    const rightNotes = ev.notes.filter((n) => n.hand === 'right');
    const leftNotes = ev.notes.filter((n) => n.hand === 'left');

    trebleGroups.push(
      prepareGroup(
        rightNotes,
        'treble',
        offset,
        absIdx,
        ev.time,
        cx,
        keySig,
        isCurrent,
        isPast,
        barBefore,
        isWaiting,
        handFilter === 'left'
      )
    );
    bassGroups.push(
      prepareGroup(
        leftNotes,
        'bass',
        offset,
        absIdx,
        ev.time,
        cx,
        keySig,
        isCurrent,
        isPast,
        barBefore,
        isWaiting,
        handFilter === 'right'
      )
    );
  });

  const trebleLines = [38, 36, 34, 32, 30];
  const bassLines = [26, 24, 22, 20, 18];
  const topY = TREBLE_TOP_Y;
  const bottomY = yForStep(18, 'bass');
  const midBraceY = (topY + bottomY) / 2;
  const keyAccSymbol = keySig.fifths < 0 ? '♭' : '♯';

  return (
    <div className="sheet-music-wrap" ref={wrapRef} aria-label="Notenblatt-Vorschau">
      <svg
        className="sheet-music-svg"
        viewBox={`0 0 ${viewWidth} ${VIEW_HEIGHT}`}
        preserveAspectRatio="none"
      >
        {/* Paper background */}
        <rect x={0} y={0} width={viewWidth} height={VIEW_HEIGHT} rx={6} fill="#f8fafc" />

        {/* Grand staff curved piano brace */}
        <path
          d={`M ${BRACE_X} ${topY} C ${BRACE_X - 8} ${topY + 14}, ${BRACE_X - 2} ${midBraceY - 14}, ${BRACE_X - 9} ${midBraceY} C ${BRACE_X - 2} ${midBraceY + 14}, ${BRACE_X - 8} ${bottomY - 14}, ${BRACE_X} ${bottomY}`}
          fill="none"
          stroke="#0f172a"
          strokeWidth={2.2}
          strokeLinecap="round"
        />
        <line x1={BRACE_X + 2} x2={BRACE_X + 2} y1={topY} y2={bottomY} stroke="#0f172a" strokeWidth={1.6} />

        {/* Treble staff lines */}
        {trebleLines.map((s) => {
          const y = yForStep(s, 'treble');
          return (
            <line
              key={`t-${s}`}
              x1={BRACE_X + 2}
              x2={viewWidth - 8}
              y1={y}
              y2={y}
              stroke="#94a3b8"
              strokeWidth={0.95}
              opacity={handFilter === 'left' ? 0.35 : 0.92}
            />
          );
        })}

        {/* Bass staff lines */}
        {bassLines.map((s) => {
          const y = yForStep(s, 'bass');
          return (
            <line
              key={`b-${s}`}
              x1={BRACE_X + 2}
              x2={viewWidth - 8}
              y1={y}
              y2={y}
              stroke="#94a3b8"
              strokeWidth={0.95}
              opacity={handFilter === 'right' ? 0.35 : 0.92}
            />
          );
        })}

        {/* Clef symbols */}
        <text
          x={CLEF_X}
          y={yForStep(32, 'treble') + 10}
          fontSize={42}
          fill="#0f172a"
          fontFamily="serif"
          opacity={handFilter === 'left' ? 0.35 : 1}
        >
          𝄞
        </text>
        <text
          x={CLEF_X + 1}
          y={yForStep(22, 'bass') + 9}
          fontSize={33}
          fill="#312e81"
          fontFamily="serif"
          opacity={handFilter === 'right' ? 0.35 : 1}
        >
          𝄢
        </text>

        {/* Key Signature */}
        {keySig.trebleSteps.map((step, i) => (
          <text
            key={`kt-${i}`}
            x={KEYSIG_START_X + i * KEYSIG_SPACING}
            y={yForStep(step, 'treble') + 4.5}
            fontSize={14}
            fontWeight={700}
            fill="#0f172a"
            textAnchor="middle"
            opacity={handFilter === 'left' ? 0.35 : 1}
          >
            {keyAccSymbol}
          </text>
        ))}
        {keySig.bassSteps.map((step, i) => (
          <text
            key={`kb-${i}`}
            x={KEYSIG_START_X + i * KEYSIG_SPACING}
            y={yForStep(step, 'bass') + 4.5}
            fontSize={14}
            fontWeight={700}
            fill="#312e81"
            textAnchor="middle"
            opacity={handFilter === 'right' ? 0.35 : 1}
          >
            {keyAccSymbol}
          </text>
        ))}

        {/* Key signature badge */}
        <text
          x={viewWidth - 10}
          y={13}
          fontSize={9.5}
          fill="#64748b"
          textAnchor="end"
          fontWeight={600}
        >
          {keySig.label}
        </text>

        {/* Subtle Measure Barlines & Clickable Slot Columns */}
        {visibleEvents.map((ev, offset) => {
          const absIdx = startIdx + offset;
          const slotLeft = clefMargin + offset * slotWidth;
          const isCurrent = absIdx === currentIndex;
          const barBefore = barBeforeMap.get(absIdx) ?? false;

          return (
            <g
              key={`slot-${ev.id}`}
              onClick={() => onSelectEvent?.(absIdx)}
              style={{ cursor: onSelectEvent ? 'pointer' : 'default' }}
            >
              {barBefore && offset > 0 && (
                <line
                  x1={slotLeft}
                  x2={slotLeft}
                  y1={topY}
                  y2={bottomY}
                  stroke="#cbd5e1"
                  strokeWidth={1.2}
                />
              )}
              <rect
                x={slotLeft + 2}
                y={8}
                width={Math.max(4, slotWidth - 4)}
                height={VIEW_HEIGHT - 16}
                rx={6}
                fill={
                  isCurrent
                    ? isWaiting
                      ? 'rgba(251, 191, 36, 0.22)'
                      : 'rgba(52, 211, 153, 0.16)'
                    : 'transparent'
                }
                stroke={
                  isCurrent
                    ? isWaiting
                      ? 'rgba(217, 119, 6, 0.55)'
                      : 'rgba(16, 185, 129, 0.45)'
                    : 'transparent'
                }
                strokeWidth={1.2}
              />
            </g>
          );
        })}

        {/* Beamed Note Layers */}
        {renderClefLayer(trebleGroups, 'treble', isWaiting, matchedMidis, handFilter === 'left')}
        {renderClefLayer(bassGroups, 'bass', isWaiting, matchedMidis, handFilter === 'right')}
      </svg>
    </div>
  );
};
