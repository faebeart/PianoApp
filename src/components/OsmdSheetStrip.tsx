import React, { useEffect, useRef, useState } from 'react';

interface OsmdSheetStripProps {
  musicXml: string;
  currentIndex: number;
  onFallback?: () => void;
}

interface OsmdCursorLike {
  show: () => void;
  reset: () => void;
  next: () => void;
  cursorElement?: HTMLElement | null;
  Iterator?: { EndReached?: boolean };
}

interface OsmdInstanceLike {
  load: (content: string) => Promise<void>;
  render: () => void;
  zoom: number;
  cursor: OsmdCursorLike;
}

/**
 * Lazy-loaded OpenSheetMusicDisplay renderer for `.musicxml` / `.mxl` scores.
 * Shows real publisher-grade engraving (original beams, slurs, ties, rests,
 * time signatures, dynamics, and barlines) with a live horizontal Wait-Mode cursor.
 */
export const OsmdSheetStrip: React.FC<OsmdSheetStripProps> = ({
  musicXml,
  currentIndex,
  onFallback,
}) => {
  const scrollRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const osmdRef = useRef<OsmdInstanceLike | null>(null);
  const cursorStepRef = useRef(0);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;

    const init = async () => {
      const container = containerRef.current;
      if (!container) return;

      setLoading(true);
      container.innerHTML = '';
      cursorStepRef.current = 0;

      try {
        const mod = await import('opensheetmusicdisplay');
        if (cancelled) return;

        const OSMD = mod.OpenSheetMusicDisplay;
        const osmd = new OSMD(container, {
          autoResize: true,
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
              alpha: 0.48,
              follow: false,
            },
          ],
        }) as unknown as OsmdInstanceLike;

        osmd.zoom = 0.72;
        await osmd.load(musicXml);
        if (cancelled) return;

        osmd.render();
        osmd.cursor.show();
        osmdRef.current = osmd;
        setLoading(false);
      } catch {
        if (!cancelled) {
          setLoading(false);
          onFallback?.();
        }
      }
    };

    init();
    return () => {
      cancelled = true;
      osmdRef.current = null;
    };
  }, [musicXml, onFallback]);

  // Sync OSMD cursor to currentIndex smoothly
  useEffect(() => {
    const osmd = osmdRef.current;
    const scroller = scrollRef.current;
    if (!osmd || loading) return;

    try {
      if (currentIndex < cursorStepRef.current) {
        osmd.cursor.reset();
        cursorStepRef.current = 0;
      }

      const maxSteps = Math.max(0, currentIndex - cursorStepRef.current);
      for (let i = 0; i < maxSteps; i++) {
        if (osmd.cursor.Iterator?.EndReached) break;
        osmd.cursor.next();
        cursorStepRef.current++;
      }

      const cursorEl = osmd.cursor.cursorElement;
      if (cursorEl && scroller) {
        const cRect = cursorEl.getBoundingClientRect();
        const sRect = scroller.getBoundingClientRect();
        const targetScroll = scroller.scrollLeft + (cRect.left - sRect.left) - sRect.width * 0.25;
        scroller.scrollTo({ left: Math.max(0, targetScroll), behavior: 'smooth' });
      }
    } catch {
      // Ignore transient cursor errors during resize/reload
    }
  }, [currentIndex, loading]);

  return (
    <div className="osmd-wrap" ref={scrollRef} aria-label="Original-Notenblatt">
      {loading && <div className="osmd-loading">Lade Original-Notenbild…</div>}
      <div ref={containerRef} className="osmd-canvas" />
    </div>
  );
};
