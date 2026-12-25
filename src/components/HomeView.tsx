import React, { useRef, useState } from 'react';
import {
  Download,
  FileJson,
  Info,
  Music,
  Play,
  Sparkles,
  Trash2,
  Upload,
  Video,
} from 'lucide-react';
import type { SongData } from '../types';
import { formatTime } from '../core/music';
import { exportSongJson } from '../core/storage';

interface HomeViewProps {
  savedSongs: SongData[];
  errorMessage: string | null;
  onSelectVideo: (file: File) => void;
  onStartDemo: () => void;
  onImportJson: (file: File) => void;
  onDeleteSong: (fingerprint: string) => void;
  onPromptVideoForSong: (song: SongData, file: File) => void;
}

export const HomeView: React.FC<HomeViewProps> = ({
  savedSongs,
  errorMessage,
  onSelectVideo,
  onStartDemo,
  onImportJson,
  onDeleteSong,
  onPromptVideoForSong,
}) => {
  const videoInputRef = useRef<HTMLInputElement>(null);
  const jsonInputRef = useRef<HTMLInputElement>(null);
  const relinkInputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [pendingRelinkSong, setPendingRelinkSong] = useState<SongData | null>(null);

  const handleVideoFile = (file: File | undefined) => {
    if (!file) return;
    onSelectVideo(file);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      handleVideoFile(file);
    }
  };

  const triggerRelink = (song: SongData) => {
    setPendingRelinkSong(song);
    relinkInputRef.current?.click();
  };

  return (
    <div className="home-shell">
      <header className="home-header">
        <div className="brand">
          <div className="brand-mark" aria-hidden="true">
            <Music size={26} />
          </div>
          <div>
            <h1>PianoWait</h1>
            <p>Synthesia-Videos mit akustischem Klavier &amp; Wait-Mode üben</p>
          </div>
        </div>

        <button className="btn" onClick={() => jsonInputRef.current?.click()}>
          <FileJson size={18} />
          Timeline (.json) laden
        </button>
      </header>

      {errorMessage && (
        <div className="error-banner" role="alert">
          {errorMessage}
        </div>
      )}

      <section className="home-grid">
        <div
          className={`dropzone-card${dragging ? ' dragging' : ''}`}
          role="button"
          tabIndex={0}
          onClick={() => videoInputRef.current?.click()}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              videoInputRef.current?.click();
            }
          }}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={handleDrop}
        >
          <div className="dropzone-icon">
            <Upload size={26} />
          </div>
          <h2>Eigenes Piano-Video laden</h2>
          <p>
            Wähle eine lokale <code>.mp4</code> oder <code>.webm</code> Datei. Alles bleibt 100&nbsp;%
            offline auf deinem Gerät – kein Upload nötig.
          </p>
          <button
            className="btn btn-primary"
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              videoInputRef.current?.click();
            }}
          >
            <Video size={18} />
            Video auswählen
          </button>
        </div>

        <div className="demo-card">
          <div>
            <span className="demo-badge">
              <Sparkles size={14} />
              Sofort startklar
            </span>
            <h2>Demo-Song testen</h2>
            <p>
              Probiere den akustischen Mikrofon-<strong>Wait-Mode</strong>, „10 Schritte zurück“
              und A-B-Loops sofort mit <strong>Ode an die Freude</strong> aus.
            </p>
          </div>
          <button className="btn btn-emerald" onClick={onStartDemo}>
            <Play size={18} />
            Demo starten
          </button>
        </div>
      </section>

      {savedSongs.length > 0 && (
        <section className="card-section">
          <div className="section-header">
            <h3>
              <Music size={17} />
              Gespeicherte Timelines ({savedSongs.length})
            </h3>
          </div>
          <div className="song-list">
            {savedSongs.map((song) => {
              const totalNotes = song.events.reduce((sum, ev) => sum + ev.notes.length, 0);
              const dateStr = new Date(song.createdAt).toLocaleDateString('de-DE');
              return (
                <div className="song-row" key={song.fingerprint}>
                  <div className="song-meta">
                    <div className="song-title">{song.title}</div>
                    <div className="song-sub">
                      {song.events.length} Schritte · {totalNotes} Noten · {formatTime(song.duration)}{' '}
                      · {dateStr}
                    </div>
                  </div>
                  <div className="song-actions">
                    <button
                      className="btn btn-sm btn-primary"
                      onClick={() => triggerRelink(song)}
                      title="Passende Video-Datei öffnen und sofort weiterüben"
                    >
                      <Play size={15} />
                      Video öffnen
                    </button>
                    <button
                      className="btn btn-sm btn-icon"
                      onClick={() => exportSongJson(song)}
                      title="Timeline als JSON exportieren"
                      aria-label="Exportieren"
                    >
                      <Download size={15} />
                    </button>
                    <button
                      className="btn btn-sm btn-icon btn-danger"
                      onClick={() => onDeleteSong(song.fingerprint)}
                      title="Timeline löschen"
                      aria-label="Löschen"
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      <div className="info-banner">
        <Info size={18} style={{ flexShrink: 0, marginTop: 2 }} />
        <div>
          <strong>Tipp für Android &amp; akustisches Klavier:</strong> Stelle das Handy im Querformat
          aufs Notenpult und tippe im Chrome-Menü auf <em>„Zum Startbildschirm hinzufügen“</em>. Für
          den Mikrofonzugriff benötigt Android eine sichere <strong>HTTPS</strong>-Seite (z.&nbsp;B.
          kostenlos über GitHub Pages) oder <code>localhost</code>. Im Wait-Mode wird der Video-Ton
          automatisch stummgeschaltet, damit das Mikrofon nur dein Klavier hört.
        </div>
      </div>

      {/* Hidden File Inputs */}
      <input
        ref={videoInputRef}
        type="file"
        accept="video/*"
        hidden
        onChange={(e) => {
          handleVideoFile(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
      <input
        ref={jsonInputRef}
        type="file"
        accept="application/json,.json"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onImportJson(f);
          e.target.value = '';
        }}
      />
      <input
        ref={relinkInputRef}
        type="file"
        accept="video/*"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f && pendingRelinkSong) {
            onPromptVideoForSong(pendingRelinkSong, f);
          }
          setPendingRelinkSong(null);
          e.target.value = '';
        }}
      />
    </div>
  );
};
