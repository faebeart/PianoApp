import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, FileJson, ScanSearch, X } from 'lucide-react';
import type {
  CalibrationConfig,
  KeyRangePreset,
  NormalizedRect,
  ScanMode,
  ScanProgress,
  SongData,
} from '../types';
import {
  computeKeyGeometry,
  detectPresetForRange,
  formatTime,
  KEY_RANGE_PRESETS,
  midiToNoteName,
} from '../core/music';
import { scanVideoFile } from '../core/videoScanner';
import { parseSongJson } from '../core/storage';

interface CalibrationViewProps {
  videoUrl: string;
  videoTitle: string;
  fingerprint: string;
  initialCalibration?: CalibrationConfig;
  onCancel: () => void;
  onComplete: (song: SongData) => void;
}

type DragMode = 'move' | 'nw' | 'ne' | 'sw' | 'se';

const DEFAULT_RECT: NormalizedRect = { x: 0.02, y: 0.74, width: 0.96, height: 0.24 };

function clampRect(rect: NormalizedRect): NormalizedRect {
  const minW = 0.2;
  const minH = 0.06;
  const width = Math.max(minW, Math.min(1, rect.width));
  const height = Math.max(minH, Math.min(0.65, rect.height));
  const x = Math.max(0, Math.min(1 - width, rect.x));
  const y = Math.max(0, Math.min(1 - height, rect.y));
  return { x, y, width, height };
}

export const CalibrationView: React.FC<CalibrationViewProps> = ({
  videoUrl,
  videoTitle,
  fingerprint,
  initialCalibration,
  onCancel,
  onComplete,
}) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const jsonInputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  const [duration, setDuration] = useState(0);
  const [previewTime, setPreviewTime] = useState(0);
  const [videoBounds, setVideoBounds] = useState({ left: 0, top: 0, width: 1, height: 1 });

  const [rect, setRect] = useState<NormalizedRect>(initialCalibration?.rect ?? DEFAULT_RECT);
  const [startMidi, setStartMidi] = useState(initialCalibration?.startMidi ?? 21);
  const [endMidi, setEndMidi] = useState(initialCalibration?.endMidi ?? 108);
  const [scanMode, setScanMode] = useState<ScanMode>(initialCalibration?.scanMode ?? 'keys');
  const [colorThreshold, setColorThreshold] = useState(initialCalibration?.colorThreshold ?? 46);
  const [startTime, setStartTime] = useState(initialCalibration?.startTime ?? 0);
  const [endTime, setEndTime] = useState(initialCalibration?.endTime ?? 0);

  const [scanning, setScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState<ScanProgress | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const dragStateRef = useRef<{
    mode: DragMode;
    startClientX: number;
    startClientY: number;
    initialRect: NormalizedRect;
  } | null>(null);

  const preset: KeyRangePreset = detectPresetForRange(startMidi, endMidi);

  const updateVideoBounds = () => {
    const video = videoRef.current;
    const stage = stageRef.current;
    if (!video || !stage || !video.videoWidth || !video.videoHeight) return;

    const stageRect = stage.getBoundingClientRect();
    const videoRatio = video.videoWidth / video.videoHeight;
    const stageRatio = stageRect.width / Math.max(1, stageRect.height);

    let width = stageRect.width;
    let height = stageRect.height;
    let left = 0;
    let top = 0;

    if (videoRatio > stageRatio) {
      height = width / videoRatio;
      top = (stageRect.height - height) / 2;
    } else {
      width = height * videoRatio;
      left = (stageRect.width - width) / 2;
    }

    setVideoBounds({ left, top, width, height });
  };

  useEffect(() => {
    const onResize = () => updateVideoBounds();
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      abortRef.current?.abort();
    };
  }, []);

  const keys = useMemo(
    () =>
      computeKeyGeometry(startMidi, endMidi, rect, {
        scanMode,
        whiteSampleYRatio: 0.8,
        blackSampleYRatio: 0.34,
        aboveOffsetRatio: 0.12,
      }),
    [startMidi, endMidi, rect, scanMode]
  );

  const handleLoadedMetadata = () => {
    const video = videoRef.current;
    if (!video) return;
    const dur = Number.isFinite(video.duration) ? video.duration : 0;
    setDuration(dur);
    if (!initialCalibration || initialCalibration.endTime <= 0 || initialCalibration.endTime > dur) {
      setEndTime(Number(dur.toFixed(1)));
    }
    // Seek to 20% initially to skip intro/title cards.
    const jump = Math.max(0, Math.min(dur * 0.2, Math.max(0, dur - 0.1)));
    video.currentTime = jump;
    setPreviewTime(jump);
    window.setTimeout(updateVideoBounds, 50);
  };

  const handleScrub = (val: number) => {
    setPreviewTime(val);
    if (videoRef.current) {
      videoRef.current.currentTime = val;
    }
  };

  const startDrag = (mode: DragMode, e: React.PointerEvent) => {
    if (scanning) return;
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    dragStateRef.current = {
      mode,
      startClientX: e.clientX,
      startClientY: e.clientY,
      initialRect: rect,
    };
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    const drag = dragStateRef.current;
    if (!drag || videoBounds.width <= 0 || videoBounds.height <= 0) return;

    const dx = (e.clientX - drag.startClientX) / videoBounds.width;
    const dy = (e.clientY - drag.startClientY) / videoBounds.height;
    const r = drag.initialRect;

    let next: NormalizedRect = r;
    switch (drag.mode) {
      case 'move':
        next = { x: r.x + dx, y: r.y + dy, width: r.width, height: r.height };
        break;
      case 'nw':
        next = { x: r.x + dx, y: r.y + dy, width: r.width - dx, height: r.height - dy };
        break;
      case 'ne':
        next = { x: r.x, y: r.y + dy, width: r.width + dx, height: r.height - dy };
        break;
      case 'sw':
        next = { x: r.x + dx, y: r.y, width: r.width - dx, height: r.height + dy };
        break;
      case 'se':
        next = { x: r.x, y: r.y, width: r.width + dx, height: r.height + dy };
        break;
    }

    setRect(clampRect(next));
  };

  const endDrag = () => {
    dragStateRef.current = null;
  };

  const handlePresetChange = (value: string) => {
    if (value === 'custom') return;
    const p = KEY_RANGE_PRESETS[value as Exclude<KeyRangePreset, 'custom'>];
    if (p) {
      setStartMidi(p.startMidi);
      setEndMidi(p.endMidi);
    }
  };

  const handleStartScan = async () => {
    const video = videoRef.current;
    if (!video) return;

    setErrorMsg(null);
    setScanning(true);
    const controller = new AbortController();
    abortRef.current = controller;

    const effectiveEnd = endTime > startTime && endTime <= duration ? endTime : duration;
    const calibration: CalibrationConfig = {
      rect,
      startMidi,
      endMidi,
      scanMode,
      whiteSampleYRatio: 0.8,
      blackSampleYRatio: 0.34,
      aboveOffsetRatio: 0.12,
      colorThreshold,
      stepMs: 40,
      startTime: Math.max(0, startTime),
      endTime: effectiveEnd,
    };

    try {
      const events = await scanVideoFile(
        video,
        calibration,
        (prog) => setScanProgress(prog),
        controller.signal
      );

      if (events.length === 0) {
        setErrorMsg(
          'Keine leuchtenden Tasten erkannt. Prüfe, ob der Rahmen genau über der Klaviatur liegt, und senke ggf. die Farbschwelle.'
        );
        setScanning(false);
        return;
      }

      const song: SongData = {
        version: 1,
        fingerprint,
        title: videoTitle,
        duration,
        calibration,
        events,
        createdAt: Date.now(),
      };
      onComplete(song);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setScanning(false);
        setScanProgress(null);
        return;
      }
      setErrorMsg(err instanceof Error ? err.message : 'Fehler bei der Video-Analyse.');
      setScanning(false);
    }
  };

  const handleCancelScan = () => {
    abortRef.current?.abort();
  };

  const handleImportTimeline = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = parseSongJson(text);
      onComplete({
        ...parsed,
        fingerprint,
        title: videoTitle || parsed.title,
        duration: duration > 0 ? duration : parsed.duration,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'JSON konnte nicht gelesen werden.');
    }
  };

  const phaseLabel =
    scanProgress?.phase === 'baseline'
      ? 'Grundfarbe der Tasten bestimmen…'
      : scanProgress?.phase === 'finalizing'
        ? 'Akkorde & Hände sortieren…'
        : 'Video wird gescannt…';

  return (
    <div className="calibration-shell">
      <div className="topbar">
        <div className="topbar-left">
          <button className="btn btn-sm" onClick={onCancel} disabled={scanning}>
            <ArrowLeft size={16} />
            Zurück
          </button>
          <span className="topbar-title">{videoTitle}</span>
        </div>

        <div className="topbar-right">
          <button
            className="btn btn-sm"
            disabled={scanning}
            onClick={() => jsonInputRef.current?.click()}
          >
            <FileJson size={16} />
            JSON laden
          </button>
        </div>
      </div>

      <div className="info-banner">
        <div>
          <strong>Schritt 1:</strong> Spule zu einer Stelle mit sichtbarer Klaviatur und ziehe den
          blauen Rahmen exakt über alle Tasten. Die farbigen Punkte zeigen den Messpunkt jeder Taste.
        </div>
      </div>

      <div
        className="calibration-stage"
        ref={stageRef}
        onPointerMove={handlePointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
        <video
          ref={videoRef}
          src={videoUrl}
          playsInline
          muted
          preload="auto"
          onLoadedMetadata={handleLoadedMetadata}
          onLoadedData={updateVideoBounds}
        />

        {/* Overlay positioned strictly over the rendered video box */}
        <div
          className="calib-overlay"
          style={{
            left: `${videoBounds.left}px`,
            top: `${videoBounds.top}px`,
            width: `${videoBounds.width}px`,
            height: `${videoBounds.height}px`,
            right: 'auto',
            bottom: 'auto',
          }}
        >
          {/* Key sample points */}
          <svg className="calib-dots-svg" viewBox="0 0 100 100" preserveAspectRatio="none">
            {keys.map((key) => (
              <line
                key={`line-${key.midi}`}
                x1={key.x * 100}
                y1={rect.y * 100}
                x2={key.x * 100}
                y2={(rect.y + rect.height) * 100}
                stroke={key.isBlack ? 'rgba(167,139,250,0.22)' : 'rgba(255,255,255,0.18)'}
                strokeWidth={0.12}
              />
            ))}
            {keys.map((key) => (
              <circle
                key={`dot-${key.midi}`}
                cx={key.sampleX * 100}
                cy={key.sampleY * 100}
                r={key.isBlack ? 0.34 : 0.4}
                fill={key.isBlack ? '#fbbf24' : '#34d399'}
                opacity={0.92}
              />
            ))}
          </svg>

          {/* Draggable/resizable rectangle */}
          <div
            className="calib-rect"
            style={{
              left: `${rect.x * 100}%`,
              top: `${rect.y * 100}%`,
              width: `${rect.width * 100}%`,
              height: `${rect.height * 100}%`,
            }}
            onPointerDown={(e) => startDrag('move', e)}
          >
            <div className="calib-handle nw" onPointerDown={(e) => startDrag('nw', e)} />
            <div className="calib-handle ne" onPointerDown={(e) => startDrag('ne', e)} />
            <div className="calib-handle sw" onPointerDown={(e) => startDrag('sw', e)} />
            <div className="calib-handle se" onPointerDown={(e) => startDrag('se', e)} />
          </div>
        </div>
      </div>

      <div className="scrubber-bar">
        <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)', minWidth: 44 }}>
          {formatTime(previewTime)}
        </span>
        <input
          type="range"
          min={0}
          max={Math.max(0.1, duration)}
          step={0.1}
          value={previewTime}
          disabled={scanning}
          onChange={(e) => handleScrub(Number(e.target.value))}
          aria-label="Videoposition"
        />
        <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)', minWidth: 44, textAlign: 'right' }}>
          {formatTime(duration)}
        </span>
      </div>

      <div className="calib-controls-grid">
        <div className="control-card">
          <label>Tastenumfang im Video</label>
          <select value={preset} onChange={(e) => handlePresetChange(e.target.value)} disabled={scanning}>
            <option value="88">88 Tasten (A0–C8)</option>
            <option value="76">76 Tasten (E1–G7)</option>
            <option value="61">61 Tasten (C2–C7)</option>
            <option value="49">49 Tasten (C2–C6)</option>
            {preset === 'custom' && (
              <option value="custom">
                Benutzerdefiniert ({midiToNoteName(startMidi)}–{midiToNoteName(endMidi)})
              </option>
            )}
          </select>
          <div style={{ display: 'flex', gap: 6, marginTop: 2 }}>
            <input
              type="number"
              min={21}
              max={endMidi - 12}
              value={startMidi}
              disabled={scanning}
              onChange={(e) => setStartMidi(Math.max(21, Math.min(endMidi - 1, Number(e.target.value))))}
              aria-label="Start MIDI"
              title="Start-MIDI (21 = A0)"
            />
            <input
              type="number"
              min={startMidi + 12}
              max={108}
              value={endMidi}
              disabled={scanning}
              onChange={(e) => setEndMidi(Math.min(108, Math.max(startMidi + 1, Number(e.target.value))))}
              aria-label="End MIDI"
              title="End-MIDI (108 = C8)"
            />
          </div>
        </div>

        <div className="control-card">
          <label>Erkennungsmodus</label>
          <div className="segmented">
            <button
              type="button"
              className={scanMode === 'keys' ? 'active' : ''}
              disabled={scanning}
              onClick={() => setScanMode('keys')}
            >
              Tastatur-Leuchten
            </button>
            <button
              type="button"
              className={scanMode === 'above_keys' ? 'active' : ''}
              disabled={scanning}
              onClick={() => setScanMode('above_keys')}
            >
              Balken darüber
            </button>
          </div>
          <span className="setting-hint">
            Nutze „Balken darüber“, falls Hände/Finger die Tasten im Video verdecken.
          </span>
        </div>

        <div className="control-card">
          <label>
            <span>Farbschwelle</span>
            <span>{colorThreshold}</span>
          </label>
          <input
            type="range"
            min={20}
            max={95}
            step={1}
            value={colorThreshold}
            disabled={scanning}
            onChange={(e) => setColorThreshold(Number(e.target.value))}
          />
          <span className="setting-hint">
            Niedriger = empfindlicher · Höher = weniger Fehltreffer.
          </span>
        </div>

        <div className="control-card">
          <label>Analyse-Bereich (Sek.)</label>
          <div style={{ display: 'flex', gap: 6 }}>
            <input
              type="number"
              min={0}
              max={Math.max(0, endTime - 1)}
              step={1}
              value={Math.round(startTime)}
              disabled={scanning}
              onChange={(e) => setStartTime(Math.max(0, Number(e.target.value)))}
              aria-label="Startzeit in Sekunden"
            />
            <input
              type="number"
              min={startTime + 1}
              max={Math.ceil(duration || 1)}
              step={1}
              value={Math.round(endTime || duration)}
              disabled={scanning}
              onChange={(e) => setEndTime(Math.max(startTime + 1, Number(e.target.value)))}
              aria-label="Endzeit in Sekunden"
            />
          </div>
          <span className="setting-hint">
            Tipp: Zum schnellen Testen erst 30–60 Sek. scannen.
          </span>
        </div>
      </div>

      {errorMsg && (
        <div className="error-banner" role="alert">
          {errorMsg}
        </div>
      )}

      {scanning && scanProgress ? (
        <div className="progress-card">
          <div className="section-header">
            <div>
              <strong>{phaseLabel}</strong>{' '}
              <span style={{ color: 'var(--text-muted)', fontSize: '0.86rem' }}>
                {Math.round(scanProgress.progress * 100)}% · {scanProgress.detectedNotes} Noten
                gefunden
              </span>
            </div>
            <button className="btn btn-sm btn-danger" onClick={handleCancelScan}>
              <X size={15} />
              Abbrechen
            </button>
          </div>
          <div className="progress-track">
            <div
              className="progress-fill"
              style={{ width: `${Math.round(scanProgress.progress * 100)}%` }}
            />
          </div>
        </div>
      ) : (
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
          <button
            className="btn btn-primary"
            style={{ minWidth: 220 }}
            onClick={handleStartScan}
            disabled={duration <= 0}
          >
            <ScanSearch size={18} />
            Video jetzt analysieren
          </button>
        </div>
      )}

      <input
        ref={jsonInputRef}
        type="file"
        accept="application/json,.json"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleImportTimeline(f);
          e.target.value = '';
        }}
      />
    </div>
  );
};
