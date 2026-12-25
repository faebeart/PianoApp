import React, { useEffect, useImperativeHandle, useRef } from 'react';
import type { HandFilter, MediaPlaybackHandle, SongData } from '../types';
import { isBlackKey, midiToNoteName } from '../core/music';

interface DemoCanvasPlayerProps {
  song: SongData;
  expectedMidis: Set<number>;
  matchedMidis: Set<number>;
  handFilter?: HandFilter;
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

  // Ensure a comfortable minimum span of ~36 semitones (3 octaves) so keys stay well-proportioned.
  const minSpan = 36;
  if (end - start < minSpan) {
    const pad = Math.ceil((minSpan - (end - start)) / 2);
    start = Math.max(21, start - pad);
    end = Math.min(108, Math.max(end + pad, start + minSpan));
    if (end - start < minSpan) {
      start = Math.max(21, end - minSpan);
    }
  }

  // Align to clean white-key boundaries.
  if (isBlackKey(start) && start > 21) start -= 1;
  if (isBlackKey(end) && end < 108) end += 1;

  return { startMidi: start, endMidi: end };
}

/**
 * Renders a smooth 60fps Synthesia-style falling-note waterfall for both the built-in
 * demo song and any scanned `.json` timeline (e.g. from `public/songs/`), exposing the
 * exact same MediaPlaybackHandle interface as <video>.
 */
export const DemoCanvasPlayer = React.forwardRef<MediaPlaybackHandle, DemoCanvasPlayerProps>(
  ({ song, expectedMidis, matchedMidis, handFilter = 'both' }, ref) => {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const stateRef = useRef({
      currentTime: 0,
      paused: false,
      playbackRate: 1.0,
      muted: true,
      lastFrameMs: performance.now(),
    });
    const highlightRef = useRef({ expectedMidis, matchedMidis, handFilter });
    highlightRef.current = { expectedMidis, matchedMidis, handFilter };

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

    // Cleanly reset playback cursor when switching to a different song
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
            st.currentTime = song.duration;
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

            // Background gradient
            const bgGrad = ctx.createLinearGradient(0, 0, 0, ch);
            bgGrad.addColorStop(0, '#070b12');
            bgGrad.addColorStop(1, '#0e1626');
            ctx.fillStyle = bgGrad;
            ctx.fillRect(0, 0, cw, ch);

            const kbHeight = Math.max(54, Math.min(110, ch * 0.27));
            const fallBottom = ch - kbHeight;
            const visibleSec = 3.2;
            const pxPerSec = fallBottom / visibleSec;
            const whiteW = cw / Math.max(1, whiteMidis.length);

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

            // Draw falling bars
            const {
              expectedMidis: expSet,
              matchedMidis: matchSet,
              handFilter: activeHand,
            } = highlightRef.current;
            const activeOnKeyboard = new Map<number, string>();

            for (const note of allNotes) {
              const dtStart = note.time - st.currentTime;
              const dtEnd = note.time + note.duration - st.currentTime;
              if (dtStart > visibleSec || dtEnd < -0.1) continue;

              const isDimmed = activeHand !== 'both' && note.hand !== activeHand;
              const kr = getKeyRect(note.midi);
              const yBottom = fallBottom - dtStart * pxPerSec;
              const yTop = fallBottom - dtEnd * pxPerSec;
              const h = Math.max(10, yBottom - yTop - 3);
              const drawY = Math.min(fallBottom - 2, yBottom) - h;
              const pad = kr.black ? 1 : 2;

              const isNow = dtStart <= 0.04 && dtEnd >= 0;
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
              const rx = Math.min(6, (kr.w - pad * 2) / 2);
              ctx.beginPath();
              ctx.roundRect(kr.x + pad, drawY, Math.max(4, kr.w - pad * 2), h, rx);
              ctx.fill();

              // Crisp note label inside wider bars
              if (!isDimmed && h >= 18 && kr.w >= 16) {
                ctx.shadowBlur = 0;
                ctx.fillStyle = '#071018';
                ctx.font = 'bold 10px sans-serif';
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText(
                  midiToNoteName(note.midi),
                  kr.x + kr.w / 2,
                  Math.min(fallBottom - 10, drawY + h - 10)
                );
              }
              ctx.restore();
            }

            // Glowing Wait-Line
            ctx.fillStyle = expSet.size > 0 && st.paused ? '#fbbf24' : '#34d399';
            ctx.fillRect(0, fallBottom - 3, cw, 3);

            // Bottom Piano Keyboard (white keys)
            for (const wm of whiteMidis) {
              const kr = getKeyRect(wm);
              const lit = activeOnKeyboard.get(wm);
              ctx.fillStyle = lit ?? '#e2e8f0';
              ctx.strokeStyle = '#0f172a';
              ctx.lineWidth = 1;
              ctx.fillRect(kr.x + 0.5, fallBottom, kr.w - 1, kbHeight);
              ctx.strokeRect(kr.x + 0.5, fallBottom, kr.w - 1, kbHeight);
            }

            // Black keys
            for (let m = startMidi; m <= endMidi; m++) {
              if (!isBlackKey(m)) continue;
              const kr = getKeyRect(m);
              const lit = activeOnKeyboard.get(m);
              ctx.fillStyle = lit ?? '#0f172a';
              ctx.strokeStyle = '#334155';
              ctx.lineWidth = 0.8;
              ctx.fillRect(kr.x, fallBottom, kr.w, kbHeight * 0.62);
              ctx.strokeRect(kr.x, fallBottom, kr.w, kbHeight * 0.62);
            }
          }
        }

        rafId = requestAnimationFrame(draw);
      };

      rafId = requestAnimationFrame(draw);
      return () => cancelAnimationFrame(rafId);
    }, [song]);

    return <canvas ref={canvasRef} aria-label="Synthesia Noten-Vorschau" />;
  }
);

DemoCanvasPlayer.displayName = 'DemoCanvasPlayer';
