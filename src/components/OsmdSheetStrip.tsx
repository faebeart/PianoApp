import React, { useEffect, useRef, useState } from 'react';
import type { HandFilter } from '../types';

interface OsmdSheetStripProps {
  musicXml: string;
  currentIndex: number;
  handFilter?: HandFilter;
  onFallback?: () => void;
}

interface CursorPos {
  x: number;
  y: number;
  height: number;
}

interface OsmdCursorLike {
  show: () => void;
  hide: () => void;
  reset: () => void;
  next: () => void;
  cursorElement?: HTMLElement | null;
  Iterator?: { EndReached?: boolean };
  NotesUnderCursor?: () => Array<{ isRest?: () => boolean }>;
}

interface OsmdEngravingRulesLike {
  PageTopMargin: number;
  PageBottomMargin: number;
  PageLeftMargin: number;
  PageRightMargin: number;
  PageTopMarginNarrow: number;
  StaffDistance: number;
  BetweenStaffDistance: number;
  MinimumDistanceBetweenSystems: number;
}

interface OsmdInstanceLike {
  load: (content: string) => Promise<void>;
  render: () => void;
  zoom: number;
  cursor: OsmdCursorLike;
  EngravingRules?: OsmdEngravingRulesLike;
}

function getRenderedSvg(container: HTMLElement): SVGSVGElement | null {
  return container.querySelector('svg');
}

/**
 * Heavily optimized, lazy-loaded OpenSheetMusicDisplay renderer for `.musicxml` / `.mxl` scores.
 * - Loads & renders strictly ONCE per song (never resets on playback ticks).
 * - Tightly frames both Treble (Right Hand) and Bass (Left Hand) inside the strip with auto-fit zoom.
 * - Pre-indexes every playable note's `(x, y, height)` once during init, then moves a lightweight
 *   GPU-accelerated overlay cursor (`translate3d`) in O(1) time with zero layout thrashing.
 */
export const OsmdSheetStrip: React.FC<OsmdSheetStripProps> = React.memo(
  ({ musicXml, currentIndex, handFilter = 'both', onFallback }) => {
    const scrollRef = useRef<HTMLDivElement>(null);
    const containerRef = useRef<HTMLDivElement>(null);
    const fastCursorRef = useRef<HTMLDivElement>(null);
    const positionsRef = useRef<CursorPos[]>([]);
    const onFallbackRef = useRef(onFallback);
    onFallbackRef.current = onFallback;

    const currentIndexRef = useRef(currentIndex);
    currentIndexRef.current = currentIndex;

    const [loading, setLoading] = useState(true);
    const [readyVersion, setReadyVersion] = useState(0);

    useEffect(() => {
      let cancelled = false;

      const init = async () => {
        const container = containerRef.current;
        const scroller = scrollRef.current;
        if (!container || !scroller) return;

        setLoading(true);
        positionsRef.current = [];
        container.innerHTML = '';
        container.style.marginTop = '0px';

        try {
          const mod = await import('opensheetmusicdisplay');
          if (cancelled) return;

          const OSMD = mod.OpenSheetMusicDisplay;
          const osmd = new OSMD(container, {
            autoResize: false,
            backend: 'svg',
            renderSingleHorizontalStaffline: true,
            drawTitle: false,
            drawSubtitle: false,
            drawComposer: false,
            drawLyricist: false,
            drawPartNames: false,
            drawCredits: false,
            drawMeasureNumbers: true,
            drawTimeSignatures: true,
            cursorsOptions: [
              {
                type: 0,
                color: '#f59e0b',
                alpha: 0.4,
                follow: false,
              },
            ],
          }) as unknown as OsmdInstanceLike;

          // Eliminate huge default page margins & tighten vertical grand-staff spacing
          if (osmd.EngravingRules) {
            osmd.EngravingRules.PageTopMargin = 0.25;
            osmd.EngravingRules.PageBottomMargin = 0.25;
            osmd.EngravingRules.PageLeftMargin = 0.6;
            osmd.EngravingRules.PageRightMargin = 0.6;
            osmd.EngravingRules.PageTopMarginNarrow = 0.25;
            osmd.EngravingRules.StaffDistance = 4.2;
            osmd.EngravingRules.BetweenStaffDistance = 4.2;
            osmd.EngravingRules.MinimumDistanceBetweenSystems = 1;
          }

          const availH = Math.max(96, scroller.clientHeight - 8);
          osmd.zoom = availH <= 140 ? 0.56 : 0.72;

          await osmd.load(musicXml);
          if (cancelled) return;

          osmd.render();

          // Auto-fit zoom if both staves together still exceed the strip height
          const firstSvg = getRenderedSvg(container);
          if (firstSvg) {
            const svgRect = firstSvg.getBoundingClientRect();
            const svgH = svgRect.height || Number(firstSvg.getAttribute('height')) || 0;
            if (svgH > availH + 4) {
              const fittedZoom = Math.max(0.38, Math.min(0.9, osmd.zoom * (availH / svgH) * 0.96));
              if (Math.abs(fittedZoom - osmd.zoom) > 0.03) {
                osmd.zoom = fittedZoom;
                osmd.render();
              }
            }
          }

          if (cancelled) return;

          // Trim any residual empty top whitespace inside the SVG (common in OSMD scores)
          let topTrimPx = 0;
          const finalSvg = getRenderedSvg(container);
          if (finalSvg) {
            try {
              const bbox = finalSvg.getBBox();
              const viewBox = finalSvg.viewBox?.baseVal;
              if (bbox && bbox.y > 10 && viewBox && viewBox.height > 0) {
                const scaleY = finalSvg.getBoundingClientRect().height / viewBox.height;
                topTrimPx = Math.max(0, Math.floor((bbox.y - 6) * scaleY));
                // Keep bottom fully visible while shifting whitespace above the top staff out
                if (topTrimPx > 4 && topTrimPx < availH * 0.65) {
                  container.style.marginTop = `-${topTrimPx}px`;
                }
              }
            } catch {
              // Ignore getBBox errors on hidden SVG elements
            }
          }

          // Pre-index every playable cursor position ONCE in a single pass
          const positions: CursorPos[] = [];
          osmd.cursor.show();
          osmd.cursor.reset();

          const maxGuard = 6000;
          for (let step = 0; step < maxGuard; step++) {
            const notes = osmd.cursor.NotesUnderCursor?.();
            const isRestOnly =
              Array.isArray(notes) &&
              notes.length > 0 &&
              notes.every((n) => typeof n.isRest === 'function' && n.isRest());

            const el = osmd.cursor.cursorElement;
            if (!isRestOnly && el) {
              positions.push({
                x: el.offsetLeft,
                y: Math.max(0, el.offsetTop - topTrimPx),
                height: Math.max(36, el.offsetHeight),
              });
            }

            if (osmd.cursor.Iterator?.EndReached) break;
            osmd.cursor.next();
          }

          // Hide OSMD's heavy DOM cursor forever — our GPU overlay handles all motion!
          osmd.cursor.hide();
          positionsRef.current = positions;

          setLoading(false);
          setReadyVersion((v) => v + 1);
        } catch {
          if (!cancelled) {
            setLoading(false);
            onFallbackRef.current?.();
          }
        }
      };

      init();
      return () => {
        cancelled = true;
      };
    }, [musicXml]);

    // O(1) GPU-accelerated cursor movement + smart lookahead scroll (zero reflow!)
    useEffect(() => {
      const cursorEl = fastCursorRef.current;
      const scroller = scrollRef.current;
      const positions = positionsRef.current;
      if (!cursorEl || !scroller || loading || positions.length === 0) {
        if (cursorEl) cursorEl.style.opacity = '0';
        return;
      }

      const clampedIdx = Math.max(0, Math.min(positions.length - 1, currentIndex));
      const pos = positions[clampedIdx];

      let cursorY = pos.y;
      let cursorH = pos.height;
      if (handFilter === 'right') {
        // Highlight top Treble row only
        cursorY = pos.y;
        cursorH = Math.max(24, Math.round(pos.height * 0.45));
      } else if (handFilter === 'left') {
        // Highlight bottom Bass row only
        cursorY = pos.y + Math.round(pos.height * 0.55);
        cursorH = Math.max(24, Math.round(pos.height * 0.45));
      }

      cursorEl.style.opacity = '1';
      cursorEl.style.height = `${cursorH}px`;
      cursorEl.style.transform = `translate3d(${pos.x}px, ${cursorY}px, 0)`;

      // Only scroll when cursor approaches right edge (>65%) or exits left (<12%)
      const viewW = scroller.clientWidth;
      const left = scroller.scrollLeft;
      const relX = pos.x - left;
      if (relX > viewW * 0.65 || relX < viewW * 0.12) {
        scroller.scrollLeft = Math.max(0, pos.x - viewW * 0.22);
      }
    }, [currentIndex, handFilter, loading, readyVersion]);

    const cursorClass =
      handFilter === 'right'
        ? 'osmd-fast-cursor hand-right'
        : handFilter === 'left'
          ? 'osmd-fast-cursor hand-left'
          : 'osmd-fast-cursor';

    return (
      <div className="osmd-wrap" ref={scrollRef} aria-label="Original-Notenblatt">
        {loading && <div className="osmd-loading">Lade Original-Notenbild…</div>}
        <div className="osmd-canvas-stage">
          <div ref={containerRef} className="osmd-canvas" />
          <div ref={fastCursorRef} className={cursorClass} />
        </div>
      </div>
    );
  }
);

OsmdSheetStrip.displayName = 'OsmdSheetStrip';
