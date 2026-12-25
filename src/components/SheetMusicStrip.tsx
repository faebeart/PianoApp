import React, { useMemo } from 'react';
import type { DetectedNote, HandFilter, PracticeEvent } from '../types';
import {
  computeLedgerLineSteps,
  computeNoteheadOffsets,
  detectAccidentalPreference,
  durationToNoteType,
  midiToStaffNote,
} from '../core/notation';

interface SheetMusicStripProps {
  events: PracticeEvent[];
  currentIndex: number;
  isWaiting: boolean;
  matchedMidis: Set<number>;
  handFilter: HandFilter;
  onSelectEvent?: (index: number) => void;
}

const STEP_PX = 4.2; // half-line spacing
const TREBLE_TOP_Y = 18; // F5 (diatonicStep 38)
const BASS_TOP_Y = 66; // A3 (diatonicStep 26)
const VIEW_HEIGHT = 112;
const CLEF_MARGIN = 52;
const SLOT_WIDTH = 56;
const VISIBLE_BEFORE = 1;
const VISIBLE_AFTER = 7;

function yForStep(step: number, clef: 'treble' | 'bass'): number {
  if (clef === 'treble') {
    return TREBLE_TOP_Y + (38 - step) * STEP_PX;
  }
  return BASS_TOP_Y + (26 - step) * STEP_PX;
}

function renderStaffGroup(
  notes: DetectedNote[],
  clef: 'treble' | 'bass',
  cx: number,
  pref: 'sharp' | 'flat',
  isCurrent: boolean,
  isPast: boolean,
  isWaiting: boolean,
  matchedMidis: Set<number>,
  dimmed: boolean
) {
  if (notes.length === 0) return null;

  const positioned = notes
    .map((n) => ({ note: n, pos: midiToStaffNote(n.midi, pref) }))
    .sort((a, b) => a.pos.diatonicStep - b.pos.diatonicStep);

  const offsets = computeNoteheadOffsets(positioned.map((p) => p.pos.diatonicStep));
  const midStep = clef === 'treble' ? 34 : 22;
  const avgStep =
    positioned.reduce((s, p) => s + p.pos.diatonicStep, 0) / positioned.length;
  const stemUp = avgStep < midStep;
  const stemDir = stemUp ? -1 : 1;

  const minY = Math.min(...positioned.map((p) => yForStep(p.pos.diatonicStep, clef)));
  const maxY = Math.max(...positioned.map((p) => yForStep(p.pos.diatonicStep, clef)));

  const groupNoteType = durationToNoteType(Math.max(...notes.map((n) => n.duration)));
  const isHollow = groupNoteType === 'whole' || groupNoteType === 'half';
  const showStem = groupNoteType !== 'whole';
  const showFlag = groupNoteType === 'eighth';

  const baseColor = dimmed
    ? '#94a3b8'
    : isPast
      ? '#64748b'
      : clef === 'treble'
        ? '#0f172a'
        : '#312e81';

  const ledgerSet = new Set<number>();
  for (const p of positioned) {
    for (const ls of computeLedgerLineSteps(p.pos.diatonicStep, clef)) {
      ledgerSet.add(ls);
    }
  }

  const stemX = stemUp ? cx + 5.2 : cx - 5.2;
  const stemStartY = stemUp ? maxY : minY;
  const stemEndY = (stemUp ? minY : maxY) + stemDir * 21;

  return (
    <g opacity={dimmed ? 0.28 : isPast ? 0.45 : 1}>
      {/* Ledger lines */}
      {Array.from(ledgerSet).map((ls) => {
        const ly = yForStep(ls, clef);
        return (
          <line
            key={`l-${ls}`}
            x1={cx - 10}
            x2={cx + 12}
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
          x1={stemX}
          x2={stemX}
          y1={stemStartY}
          y2={stemEndY}
          stroke={isCurrent && isWaiting ? '#b45309' : baseColor}
          strokeWidth={1.35}
        />
      )}

      {/* Eighth-note flag */}
      {showFlag && (
        <path
          d={
            stemUp
              ? `M ${stemX} ${stemEndY} Q ${stemX + 9} ${stemEndY + 5} ${stemX + 5} ${stemEndY + 13}`
              : `M ${stemX} ${stemEndY} Q ${stemX + 9} ${stemEndY - 5} ${stemX + 5} ${stemEndY - 13}`
          }
          fill="none"
          stroke={isCurrent && isWaiting ? '#b45309' : baseColor}
          strokeWidth={1.4}
        />
      )}

      {/* Noteheads + Accidentals */}
      {positioned.map((p, idx) => {
        const ny = yForStep(p.pos.diatonicStep, clef);
        const nx = cx + offsets[idx] * 9.5;
        const matched = isCurrent && matchedMidis.has(p.note.midi);
        const color = matched
          ? '#059669'
          : isCurrent && isWaiting
            ? '#d97706'
            : baseColor;

        return (
          <g key={`${clef}-${p.note.midi}`}>
            {p.pos.accidental && (
              <text
                x={nx - 11}
                y={ny + 3.5}
                fontSize={12}
                fontWeight={700}
                fill={color}
                textAnchor="middle"
              >
                {p.pos.accidental === 'flat' ? '♭' : '♯'}
              </text>
            )}
            <ellipse
              cx={nx}
              cy={ny}
              rx={5.3}
              ry={3.8}
              transform={`rotate(-18 ${nx} ${ny})`}
              fill={isHollow ? '#f8fafc' : color}
              stroke={color}
              strokeWidth={isHollow ? 1.8 : 1}
            />
          </g>
        );
      })}
    </g>
  );
}

/**
 * Lightweight live Grand Staff (Treble + Bass clef) SVG strip rendered above
 * the falling notes so players can also read how the piece looks on paper.
 */
export const SheetMusicStrip: React.FC<SheetMusicStripProps> = ({
  events,
  currentIndex,
  isWaiting,
  matchedMidis,
  handFilter,
  onSelectEvent,
}) => {
  const pref = useMemo(() => detectAccidentalPreference(events), [events]);

  const startIdx = Math.max(0, currentIndex - VISIBLE_BEFORE);
  const endIdx = Math.min(events.length, currentIndex + VISIBLE_AFTER + 1);
  const visibleCount = Math.max(VISIBLE_AFTER + 2, endIdx - startIdx);
  const viewWidth = CLEF_MARGIN + visibleCount * SLOT_WIDTH + 10;

  const trebleLines = [38, 36, 34, 32, 30];
  const bassLines = [26, 24, 22, 20, 18];

  return (
    <div className="sheet-music-wrap" aria-label="Notenblatt-Vorschau">
      <svg
        className="sheet-music-svg"
        viewBox={`0 0 ${viewWidth} ${VIEW_HEIGHT}`}
        preserveAspectRatio="xMinYMid meet"
      >
        {/* Paper background */}
        <rect x={0} y={0} width={viewWidth} height={VIEW_HEIGHT} rx={8} fill="#f8fafc" />

        {/* Grand staff vertical bracket */}
        <line x1={12} x2={12} y1={TREBLE_TOP_Y} y2={yForStep(18, 'bass')} stroke="#0f172a" strokeWidth={2} />

        {/* Treble staff lines */}
        {trebleLines.map((s) => {
          const y = yForStep(s, 'treble');
          return (
            <line
              key={`t-${s}`}
              x1={12}
              x2={viewWidth - 8}
              y1={y}
              y2={y}
              stroke="#94a3b8"
              strokeWidth={0.9}
              opacity={handFilter === 'left' ? 0.35 : 0.9}
            />
          );
        })}

        {/* Bass staff lines */}
        {bassLines.map((s) => {
          const y = yForStep(s, 'bass');
          return (
            <line
              key={`b-${s}`}
              x1={12}
              x2={viewWidth - 8}
              y1={y}
              y2={y}
              stroke="#94a3b8"
              strokeWidth={0.9}
              opacity={handFilter === 'right' ? 0.35 : 0.9}
            />
          );
        })}

        {/* Clef symbols */}
        <text
          x={20}
          y={yForStep(32, 'treble') + 9}
          fontSize={38}
          fill="#0f172a"
          fontFamily="serif"
          opacity={handFilter === 'left' ? 0.35 : 1}
        >
          𝄞
        </text>
        <text
          x={20}
          y={yForStep(22, 'bass') + 7}
          fontSize={29}
          fill="#312e81"
          fontFamily="serif"
          opacity={handFilter === 'right' ? 0.35 : 1}
        >
          𝄢
        </text>

        {/* Subtle key preference label */}
        <text x={viewWidth - 12} y={11} fontSize={8.5} fill="#64748b" textAnchor="end" fontWeight={600}>
          {pref === 'flat' ? '♭-Schreibweise' : '♯-Schreibweise'}
        </text>

        {/* Events */}
        {events.slice(startIdx, endIdx).map((ev, offset) => {
          const absIdx = startIdx + offset;
          const slotIdx = absIdx - currentIndex + VISIBLE_BEFORE;
          const cx = CLEF_MARGIN + slotIdx * SLOT_WIDTH + SLOT_WIDTH / 2;
          const isCurrent = absIdx === currentIndex;
          const isPast = absIdx < currentIndex;

          const rightNotes = ev.notes.filter((n) => n.hand === 'right');
          const leftNotes = ev.notes.filter((n) => n.hand === 'left');

          return (
            <g
              key={ev.id}
              onClick={() => onSelectEvent?.(absIdx)}
              style={{ cursor: onSelectEvent ? 'pointer' : 'default' }}
            >
              {isCurrent && (
                <rect
                  x={cx - SLOT_WIDTH / 2 + 3}
                  y={6}
                  width={SLOT_WIDTH - 6}
                  height={VIEW_HEIGHT - 12}
                  rx={6}
                  fill={isWaiting ? 'rgba(251, 191, 36, 0.22)' : 'rgba(52, 211, 153, 0.16)'}
                  stroke={isWaiting ? 'rgba(217, 119, 6, 0.55)' : 'rgba(16, 185, 129, 0.45)'}
                  strokeWidth={1.1}
                />
              )}

              {renderStaffGroup(
                rightNotes,
                'treble',
                cx,
                pref,
                isCurrent,
                isPast,
                isWaiting,
                matchedMidis,
                handFilter === 'left'
              )}

              {renderStaffGroup(
                leftNotes,
                'bass',
                cx,
                pref,
                isCurrent,
                isPast,
                isWaiting,
                matchedMidis,
                handFilter === 'right'
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
};
