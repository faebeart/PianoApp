import React, { useEffect, useImperativeHandle, useRef } from 'react';
import type { HandFilter, MediaPlaybackHandle, SongData } from '../types';
import { isBlackKey, midiToNoteName } from '../core/music';

interface DemoCanvasPlayerProps {
  song: SongData;
  expectedMidis: Set<number>;
  matchedMidis: Set<number>;
  heardMidis?: Set<number>;
  handFilter?: HandFilter;
  onKeyPress?: (midi: number) => void;
  onScrubDelta?: (deltaSec: number) => void;
}

interface KeyHitRect {
  midi: number;
  x: number;
  y: number;
  w: number;
  h: number;
  black: boolean;
}

function computeAutoFitRange(song: SongData): { startMidi: number; endMidi: number } {
  const allNotes = song.events.flatMap((ev) => ev.notes);
  if (allNotes.length === 0) {
    return {
      startMidi: song.calibration.startMidi,
      endMidi: song.calibration.endMidi,
    };
  }

  let minMidi = 127;
  let maxMidi = 0;
  for (const n of allNotes) {
    if (n.midi < minMidi) minMidi = n.midi;
    if (n.midi > maxMidi) maxMidi = n.midi;
  }

  let start = Math.max(21, minMidi - 5);
  let end = Math.min(108, maxMidi + 5);

  const minSpan = 36;
  if (end - start < minSpan) {
    const pad = Math.ceil((minSpan - (end - start)) / 2);
    start = Math.max(21, start - pad);
    end = Math.min(108, Math.max(end + pad, start + minSpan));
    if (end - start < minSpan) {
      start = Math.max(21, end - minSpan);
    }
  }

  if (isBlackKey(start) && start > 21) start -= 1;
  if (isBlackKey(end) && end < 108) end += 1;

  return { startMidi: start, endMidi: end };
}

/**
 * Renders a smooth 60fps Synthesia-style falling-note waterfall with a single
 * unified, interactive piano keyboard (expected/matched/heard highlights, note
 * labels, and tap-to-hit support) for both the built-in demo and `.json` songs.
 */
export const DemoCanvasPlayer = React.forwardRef<MediaPlaybackHandle, DemoCanvasPlayerProps>(
  (
    { song, expectedMidis, matchedMidis, heardMidis, handFilter = 'both', onKeyPress, onScrubDelta },
    ref
  ) => {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const keyHitRectsRef = useRef<KeyHitRect[]>([]);
    const layoutRef = useRef({ fallBottom: 240, pxPerSec: 80 });
    const scrubRef = useRef<{ pointerId: number; lastY: number } | null>(null);
    const stateRef = useRef({
      currentTime: 0,
      paused: false,
      playbackRate: 1.0,
      muted: true,
      lastFrameMs: performance.now(),
    });
    const highlightRef = useRef({
      expectedMidis,
      matchedMidis,
      heardMidis: heardMidis ?? new Set<number>(),
      handFilter,
    });
    highlightRef.current = {
      expectedMidis,
      matchedMidis,
      heardMidis: heardMidis ?? new Set<number>(),
      handFilter,
    };

    useImperativeHandle(ref, () => ({
      getCurrentTime: () => stateRef.current.currentTime,
      getDuration: () => song.duration,
      isPaused: () => stateRef.current.paused,
      play: () => {
        stateRef.current.paused = false;
        stateRef.current.lastFrameMs = performance.now();
      },
      pause: () => {
        stateRef.current.paused = true;
      },
      seek: (timeSec: number) => {
        stateRef.current.currentTime = Math.max(0, Math.min(song.duration, timeSec));
        stateRef.current.lastFrameMs = performance.now();
      },
      setPlaybackRate: (rate: number) => {
        stateRef.current.playbackRate = rate;
      },
      setMuted: (muted: boolean) => {
        stateRef.current.muted = muted;
      },
    }));

    useEffect(() => {
      stateRef.current.currentTime = 0;
      stateRef.current.paused = false;
      stateRef.current.lastFrameMs = performance.now();
    }, [song.fingerprint]);

    useEffect(() => {
      const { startMidi, endMidi } = computeAutoFitRange(song);
      const allNotes = song.events.flatMap((ev) => ev.notes);

      const whiteMidis: number[] = [];
      for (let m = startMidi; m <= endMidi; m++) {
        if (!isBlackKey(m)) whiteMidis.push(m);
      }

      let rafId = 0;

      const draw = (nowMs: number) => {
        const st = stateRef.current;
        const dt = Math.min(0.1, Math.max(0, (nowMs - st.lastFrameMs) / 1000));
        st.lastFrameMs = nowMs;

        if (!st.paused) {
          st.currentTime += dt * st.playbackRate;
          if (st.currentTime > song.duration) {
            stateRef.current.currentTime = song.duration;
            st.paused = true;
          }
        }

        const canvas = canvasRef.current;
        if (canvas) {
          const dpr = Math.min(window.devicePixelRatio || 1, 2);
          const cw = Math.max(1, canvas.clientWidth);
          const ch = Math.max(1, canvas.clientHeight);
          if (canvas.width !== Math.round(cw * dpr) || canvas.height !== Math.round(ch * dpr)) {
            canvas.width = Math.round(cw * dpr);
            canvas.height = Math.round(ch * dpr);
          }

          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

            const bgGrad = ctx.createLinearGradient(0, 0, 0, ch);
            bgGrad.addColorStop(0, '#070b12');
            bgGrad.addColorStop(1, '#0e1626');
            ctx.fillStyle = bgGrad;
            ctx.fillRect(0, 0, cw, ch);

            const kbHeight = Math.max(66, Math.min(128, ch * 0.28));
            const fallBottom = ch - kbHeight;
            const visibleSec = 3.2;
            const pxPerSec = fallBottom / visibleSec;
            layoutRef.current = { fallBottom, pxPerSec };
            const whiteW = cw / Math.max(1, whiteMidis.length);
            const blackH = kbHeight * 0.62;

            const getKeyRect = (midi: number) => {
              let whitesBefore = 0;
              for (let m = startMidi; m < midi; m++) {
                if (!isBlackKey(m)) whitesBefore++;
              }
              if (!isBlackKey(midi)) {
                return { x: whitesBefore * whiteW, w: whiteW, black: false };
              }
              const bw = whiteW * 0.62;
              return { x: whitesBefore * whiteW - bw / 2, w: bw, black: true };
            };

            // Subtle vertical octave guide lines
            ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
            ctx.lineWidth = 1;
            for (const wm of whiteMidis) {
              if (wm % 12 === 0) {
                const kr = getKeyRect(wm);
                ctx.beginPath();
                ctx.moveTo(kr.x, 0);
                ctx.lineTo(kr.x, fallBottom);
                ctx.stroke();
              }
            }

            const {
              expectedMidis: expSet,
              matchedMidis: matchSet,
              heardMidis: heardSet,
              handFilter: activeHand,
            } = highlightRef.current;
            const activeOnKeyboard = new Map<number, string>();

            // Falling note bars clipped cleanly at the top edge of the keyboard (y = fallBottom)
            // so held notes slide smoothly underneath the keys and shrink as their tail finishes.
            const visibleNotes = allNotes.filter((note) => {
              const dtStart = note.time - st.currentTime;
              const dtEnd = note.time + note.duration - st.currentTime;
              return dtStart <= visibleSec && dtEnd > 0;
            });

            // Draw white-key bars first, then black-key bars on top so narrow black notes stay crisp.
            visibleNotes.sort((a, b) => Number(isBlackKey(a.midi)) - Number(isBlackKey(b.midi)));

            ctx.save();
            ctx.beginPath();
            ctx.rect(0, 0, cw, fallBottom);
            ctx.clip();

            for (const note of visibleNotes) {
              const dtStart = note.time - st.currentTime;
              const dtEnd = note.time + note.duration - st.currentTime;
              const isDimmed = activeHand !== 'both' && note.hand !== activeHand;
              const kr = getKeyRect(note.midi);

              const rawBottom = fallBottom - dtStart * pxPerSec;
              const rawTop = fallBottom - dtEnd * pxPerSec;
              const barHeight = Math.max(10, rawBottom - rawTop - 3);
              const drawTop = rawBottom - barHeight;
              const visibleBottom = Math.min(fallBottom, rawBottom);
              const visibleTop = Math.max(0, drawTop);
              const visibleHeight = visibleBottom - visibleTop;
              if (visibleHeight <= 0) continue;

              const pad = kr.black ? 1 : 2;
              const barX = kr.x + pad;
              const barW = Math.max(4, kr.w - pad * 2);

              const isNow = dtStart <= 0.04 && dtEnd > 0;
              const isMatchedNow = !isDimmed && isNow && matchSet.has(note.midi);
              const isExpectedNow = !isDimmed && isNow && expSet.has(note.midi) && !isMatchedNow;

              let fill = note.color;
              if (isMatchedNow) fill = '#34d399';
              else if (isExpectedNow) fill = '#fbbf24';

              if (isNow && !isDimmed) {
                activeOnKeyboard.set(note.midi, fill);
              }

              ctx.save();
              if (isDimmed) {
                ctx.globalAlpha = 0.2;
              }
              if (isNow && !isDimmed) {
                ctx.shadowColor = fill;
                ctx.shadowBlur = 16;
              }
              ctx.fillStyle = fill;
              const rx = Math.min(6, barW / 2);
              ctx.beginPath();
              ctx.roundRect(barX, drawTop, barW, barHeight, rx);
              ctx.fill();

              // Crisp dark hairline outline separates consecutive notes cleanly
              ctx.shadowBlur = 0;
              ctx.strokeStyle = 'rgba(7, 11, 18, 0.45)';
              ctx.lineWidth = 1;
              ctx.stroke();

              if (!isDimmed && visibleHeight >= 18 && kr.w >= 16) {
                const labelY = Math.max(visibleTop + 9, visibleBottom - 10);
                ctx.fillStyle = '#071018';
                ctx.font = 'bold 10px sans-serif';
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText(midiToNoteName(note.midi), kr.x + kr.w / 2, labelY);
              }
              ctx.restore();
            }

            ctx.restore();

            // Glowing Wait-Line
            ctx.fillStyle = expSet.size > 0 && st.paused ? '#fbbf24' : '#34d399';
            ctx.fillRect(0, fallBottom - 3, cw, 3);

            // Unified interactive keyboard (store hit rects for pointerdown)
            const hitRects: KeyHitRect[] = [];

            // White keys
            for (const wm of whiteMidis) {
              const kr = getKeyRect(wm);
              const isMatched = matchSet.has(wm);
              const isExpected = expSet.has(wm);
              const isHeard = heardSet.has(wm);
              const activeColor = activeOnKeyboard.get(wm);

              let fill = '#eef2f7';
              if (isMatched) fill = '#34d399';
              else if (isExpected) fill = '#fbbf24';
              else if (activeColor) fill = activeColor;
              else if (isHeard) fill = '#bae6fd';

              ctx.fillStyle = fill;
              ctx.strokeStyle = isHeard ? '#38bdf8' : '#0f172a';
              ctx.lineWidth = isHeard ? 2 : 1;
              ctx.fillRect(kr.x + 0.5, fallBottom, kr.w - 1, kbHeight);
              ctx.strokeRect(kr.x + 0.5, fallBottom, kr.w - 1, kbHeight);

              const labelSize = Math.max(8, Math.min(12, Math.floor(kr.w * 0.42)));
              if (isMatched || isExpected) {
                ctx.fillStyle = '#0b0f17';
                ctx.font = `800 ${labelSize}px sans-serif`;
                ctx.textAlign = 'center';
                ctx.textBaseline = 'bottom';
                ctx.fillText(midiToNoteName(wm), kr.x + kr.w / 2, ch - 6);
              } else if (wm % 12 === 0 && kr.w >= 14) {
                ctx.fillStyle = '#64748b';
                ctx.font = `600 ${Math.max(8, labelSize - 1)}px sans-serif`;
                ctx.textAlign = 'center';
                ctx.textBaseline = 'bottom';
                ctx.fillText(midiToNoteName(wm), kr.x + kr.w / 2, ch - 5);
              }

              hitRects.push({ midi: wm, x: kr.x, y: fallBottom, w: kr.w, h: kbHeight, black: false });
            }

            // Black keys
            for (let m = startMidi; m <= endMidi; m++) {
              if (!isBlackKey(m)) continue;
              const kr = getKeyRect(m);
              const isMatched = matchSet.has(m);
              const isExpected = expSet.has(m);
              const isHeard = heardSet.has(m);
              const activeColor = activeOnKeyboard.get(m);

              let fill = '#0f172a';
              if (isMatched) fill = '#34d399';
              else if (isExpected) fill = '#fbbf24';
              else if (activeColor) fill = activeColor;
              else if (isHeard) fill = '#0284c7';

              ctx.fillStyle = fill;
              ctx.strokeStyle = isHeard ? '#38bdf8' : isExpected || isMatched ? '#0b0f17' : '#334155';
              ctx.lineWidth = isHeard ? 1.8 : 0.9;
              ctx.fillRect(kr.x, fallBottom, kr.w, blackH);
              ctx.strokeRect(kr.x, fallBottom, kr.w, blackH);

              if (isMatched || isExpected) {
                ctx.fillStyle = '#0b0f17';
                ctx.beginPath();
                ctx.arc(kr.x + kr.w / 2, fallBottom + blackH - 10, Math.min(4.5, kr.w * 0.24), 0, Math.PI * 2);
                ctx.fill();
              }

              hitRects.push({ midi: m, x: kr.x, y: fallBottom, w: kr.w, h: blackH, black: true });
            }

            keyHitRectsRef.current = hitRects;
          }
        }

        rafId = requestAnimationFrame(draw);
      };

      rafId = requestAnimationFrame(draw);
      return () => cancelAnimationFrame(rafId);
    }, [song]);

    const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
      const rect = e.currentTarget.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;

      // Vertical drag inside the falling-notes waterfall scrubs the song smoothly.
      if (y < layoutRef.current.fallBottom && onScrubDelta) {
        scrubRef.current = { pointerId: e.pointerId, lastY: e.clientY };
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // Ignore capture errors on synthetic events
        }
        return;
      }

      if (!onKeyPress) return;

      const hits = keyHitRectsRef.current;
      // Check overlapping black keys first
      for (let i = hits.length - 1; i >= 0; i--) {
        const k = hits[i];
        if (!k.black) continue;
        if (x >= k.x && x <= k.x + k.w && y >= k.y && y <= k.y + k.h) {
          onKeyPress(k.midi);
          return;
        }
      }
      for (const k of hits) {
        if (k.black) continue;
        if (x >= k.x && x <= k.x + k.w && y >= k.y && y <= k.y + k.h) {
          onKeyPress(k.midi);
          return;
        }
      }
    };

    const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
      const scrub = scrubRef.current;
      if (!scrub || scrub.pointerId !== e.pointerId || !onScrubDelta) return;
      const dy = e.clientY - scrub.lastY;
      scrub.lastY = e.clientY;
      if (dy !== 0) {
        onScrubDelta(dy / Math.max(1, layoutRef.current.pxPerSec));
      }
    };

    const endScrub = (e: React.PointerEvent<HTMLCanvasElement>) => {
      if (scrubRef.current?.pointerId === e.pointerId) {
        scrubRef.current = null;
        try {
          e.currentTarget.releasePointerCapture(e.pointerId);
        } catch {
          // Ignore release errors
        }
      }
    };

    const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
      if (!onScrubDelta || e.deltaY === 0) return;
      onScrubDelta(Math.sign(e.deltaY) * 0.45);
    };

    return (
      <canvas
        ref={canvasRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={endScrub}
        onPointerCancel={endScrub}
        onWheel={handleWheel}
        style={{
          touchAction: onScrubDelta ? 'none' : 'manipulation',
          cursor: onKeyPress ? 'pointer' : onScrubDelta ? 'ns-resize' : 'default',
        }}
        aria-label="Interaktive Synthesia Noten-Vorschau"
      />
    );
  }
);

DemoCanvasPlayer.displayName = 'DemoCanvasPlayer';
