import React, { useMemo } from 'react';
import { isBlackKey, midiToNoteName } from '../core/music';

interface MiniKeyboardProps {
  startMidi: number;
  endMidi: number;
  expectedMidis: Set<number>;
  matchedMidis: Set<number>;
  heardMidis: Set<number>;
  onKeyPress?: (midi: number) => void;
  zoomed?: boolean;
  onToggleZoom?: () => void;
}

interface KeyRect {
  midi: number;
  isBlack: boolean;
  x: number;
  w: number;
  h: number;
}

export const MiniKeyboard: React.FC<MiniKeyboardProps> = ({
  startMidi,
  endMidi,
  expectedMidis,
  matchedMidis,
  heardMidis,
  onKeyPress,
  zoomed = false,
  onToggleZoom,
}) => {
  const { visibleStart, visibleEnd } = useMemo(() => {
    if (!zoomed || expectedMidis.size === 0) {
      return { visibleStart: startMidi, visibleEnd: endMidi };
    }
    const vals = Array.from(expectedMidis);
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    const paddedMin = Math.max(startMidi, Math.min(min - 9, max - 24));
    const paddedMax = Math.min(endMidi, Math.max(max + 9, paddedMin + 28));
    // Ensure clean white-key borders
    const s = isBlackKey(paddedMin) ? Math.max(startMidi, paddedMin - 1) : paddedMin;
    const e = isBlackKey(paddedMax) ? Math.min(endMidi, paddedMax + 1) : paddedMax;
    return { visibleStart: s, visibleEnd: e };
  }, [startMidi, endMidi, expectedMidis, zoomed]);

  const { whiteKeys, blackKeys, totalWidth } = useMemo(() => {
    const whites: KeyRect[] = [];
    const blacks: KeyRect[] = [];
    const whiteW = 24;
    const whiteH = 100;
    const blackW = 15;
    const blackH = 60;
    let wIdx = 0;

    for (let m = visibleStart; m <= visibleEnd; m++) {
      if (!isBlackKey(m)) {
        whites.push({ midi: m, isBlack: false, x: wIdx * whiteW, w: whiteW, h: whiteH });
        wIdx++;
      } else {
        blacks.push({
          midi: m,
          isBlack: true,
          x: wIdx * whiteW - blackW / 2,
          w: blackW,
          h: blackH,
        });
      }
    }

    return {
      whiteKeys: whites,
      blackKeys: blacks,
      totalWidth: Math.max(whiteW, wIdx * whiteW),
    };
  }, [visibleStart, visibleEnd]);

  const renderFill = (midi: number, isBlack: boolean) => {
    const isMatched = matchedMidis.has(midi);
    const isExpected = expectedMidis.has(midi);
    const isHeard = heardMidis.has(midi);

    if (isMatched) return '#34d399';
    if (isExpected) return '#fbbf24';
    if (isHeard) return isBlack ? '#0284c7' : '#bae6fd';
    return isBlack ? '#0f172a' : '#e2e8f0';
  };

  return (
    <div className="mini-keyboard-wrap">
      <div className="mini-keyboard-header">
        <span>
          <span style={{ color: '#fbbf24' }}>●</span> Zielnote{' '}
          <span style={{ color: '#34d399', marginLeft: 8 }}>●</span> Erkannt{' '}
          <span style={{ color: '#38bdf8', marginLeft: 8 }}>●</span> Mikrofon
        </span>
        {onToggleZoom && (
          <button
            type="button"
            style={{ color: 'var(--cyan)', fontWeight: 600, fontSize: '0.72rem' }}
            onClick={onToggleZoom}
          >
            {zoomed ? 'Alle Tasten' : 'Zoom auf Zielnoten'}
          </button>
        )}
      </div>
      <svg
        className="mini-keyboard-svg"
        viewBox={`0 0 ${totalWidth} 100`}
        preserveAspectRatio="none"
        role="img"
        aria-label="Interaktive Mini-Klaviatur"
      >
        {whiteKeys.map((k) => {
          const isTarget = expectedMidis.has(k.midi) || matchedMidis.has(k.midi);
          const isHeard = heardMidis.has(k.midi);
          return (
            <g
              key={k.midi}
              onPointerDown={() => onKeyPress?.(k.midi)}
              style={{ cursor: onKeyPress ? 'pointer' : 'default' }}
            >
              <rect
                x={k.x + 0.6}
                y={0}
                width={k.w - 1.2}
                height={k.h}
                rx={2.5}
                fill={renderFill(k.midi, false)}
                stroke={isHeard ? '#38bdf8' : '#1e293b'}
                strokeWidth={isHeard ? 2 : 0.9}
              />
              {isTarget && (
                <text
                  x={k.x + k.w / 2}
                  y={k.h - 10}
                  textAnchor="middle"
                  fontSize={k.w * 0.42}
                  fontWeight={800}
                  fill="#0b0f17"
                  pointerEvents="none"
                >
                  {midiToNoteName(k.midi).replace('#', '♯')}
                </text>
              )}
              {!isTarget && k.midi % 12 === 0 && (
                <text
                  x={k.x + k.w / 2}
                  y={k.h - 7}
                  textAnchor="middle"
                  fontSize={k.w * 0.34}
                  fontWeight={600}
                  fill="#64748b"
                  pointerEvents="none"
                >
                  {midiToNoteName(k.midi)}
                </text>
              )}
            </g>
          );
        })}

        {blackKeys.map((k) => {
          const isTarget = expectedMidis.has(k.midi) || matchedMidis.has(k.midi);
          const isHeard = heardMidis.has(k.midi);
          return (
            <g
              key={k.midi}
              onPointerDown={(e) => {
                e.stopPropagation();
                onKeyPress?.(k.midi);
              }}
              style={{ cursor: onKeyPress ? 'pointer' : 'default' }}
            >
              <rect
                x={k.x}
                y={0}
                width={k.w}
                height={k.h}
                rx={2}
                fill={renderFill(k.midi, true)}
                stroke={isHeard ? '#38bdf8' : isTarget ? '#0b0f17' : '#334155'}
                strokeWidth={isHeard ? 1.8 : 0.9}
              />
              {isTarget && (
                <circle
                  cx={k.x + k.w / 2}
                  cy={k.h - 10}
                  r={3.5}
                  fill="#0b0f17"
                  pointerEvents="none"
                />
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
};
