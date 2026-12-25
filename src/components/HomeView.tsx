import React, { useRef, useState } from 'react';
import {
  Cloud,
  Download,
  FileJson,
  Info,
  Music,
  Play,
  RefreshCw,
  Sparkles,
  Trash2,
  Upload,
  Video,
} from 'lucide-react';
import type { LibrarySongEntry, SongData } from '../types';
import { formatTime } from '../core/music';
import { exportSongJson } from '../core/storage';

interface HomeViewProps {
  librarySongs: LibrarySongEntry[];
  libraryLoading: boolean;
  savedSongs: SongData[];
  errorMessage: string | null;
  onRefreshLibrary: () => void;
  onPlayLibrarySong: (entry: LibrarySongEntry, videoFile?: File) => void;
  onSelectVideo: (file: File) => void;
  onStartDemo: () => void;
  onImportJson: (file: File) => void;
  onPlaySavedSong: (song: SongData) => void;
  onDeleteSong: (fingerprint: string) => void;
  onPromptVideoForSong: (song: SongData, file: File) => void;
}

export const HomeView: React.FC<HomeViewProps> = ({
  librarySongs,
  libraryLoading,
  savedSongs,
  errorMessage,
  onRefreshLibrary,
  onPlayLibrarySong,
  onSelectVideo,
  onStartDemo,
  onImportJson,
  onPlaySavedSong,
  onDeleteSong,
  onPromptVideoForSong,
}) => {
  const videoInputRef = useRef<HTMLInputElement>(null);
  const jsonInputRef = useRef<HTMLInputElement>(null);
  const relinkInputRef = useRef<HTMLInputElement>(null);
  const libraryVideoInputRef = useRef<HTMLInputElement>(null);

  const [dragging, setDragging] = useState(false);
  const [pendingRelinkSong, setPendingRelinkSong] = useState<SongData | null>(null);
  const [pendingLibraryEntry, setPendingLibraryEntry] = useState<LibrarySongEntry | null>(null);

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

  const triggerLibraryWithVideo = (entry: LibrarySongEntry) => {
    setPendingLibraryEntry(entry);
    libraryVideoInputRef.current?.click();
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
          <h2>Eigenes Piano-Video scannen</h2>
          <p>
            Wähle eine lokale <code>.mp4</code> oder <code>.webm</code> Datei. Am PC scannen, als{' '}
            <code>.json</code> speichern &amp; per GitHub aufs Handy synchronisieren.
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

      <section className="card-section">
        <div className="section-header">
          <h3>
            <Cloud size={17} style={{ color: 'var(--cyan)' }} />
            Song-Bibliothek (GitHub)
            {librarySongs.length > 0 ? ` (${librarySongs.length})` : ''}
          </h3>
          <button
            className="btn btn-sm btn-ghost"
            onClick={onRefreshLibrary}
            disabled={libraryLoading}
            title="Song-Bibliothek neu laden"
          >
            <RefreshCw size={15} />
            Aktualisieren
          </button>
        </div>

        {libraryLoading && librarySongs.length === 0 ? (
          <div className="song-sub">Lade Song-Bibliothek…</div>
        ) : librarySongs.length === 0 ? (
          <div className="song-sub">
            Noch keine Songs in <code>public/songs/</code>. Scanne ein Video am PC, speichere die{' '}
            <code>.json</code> dort ab und pushe sie auf GitHub.
          </div>
        ) : (
          <div className="song-list">
            {librarySongs.map((entry) => (
              <div className="song-row" key={entry.file}>
                <div className="song-meta">
                  <div className="song-title">{entry.title}</div>
                  <div className="song-sub">
                    {entry.eventCount} Schritte · {entry.noteCount} Noten ·{' '}
                    {formatTime(entry.duration)} · 1-Tap Synthesia
                  </div>
                </div>
                <div className="song-actions">
                  <button
                    className="btn btn-sm btn-emerald"
                    onClick={() => onPlayLibrarySong(entry)}
                    title="Direkt als Synthesia-Animation spielen (ohne Video-Datei)"
                  >
                    <Play size={15} />
                    Spielen
                  </button>
                  <button
                    className="btn btn-sm"
                    onClick={() => triggerLibraryWithVideo(entry)}
                    title="Optional mit lokaler Video-Datei abspielen"
                  >
                    <Video size={15} />
                    + Video
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {savedSongs.length > 0 && (
        <section className="card-section">
          <div className="section-header">
            <h3>
              <Music size={17} />
              Gespeicherte Timelines (dieses Gerät) ({savedSongs.length})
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
                      className="btn btn-sm btn-emerald"
                      onClick={() => onPlaySavedSong(song)}
                      title="Direkt als Synthesia-Animation spielen (ohne Video-Datei)"
                    >
                      <Play size={15} />
                      Spielen
                    </button>
                    <button
                      className="btn btn-sm btn-primary"
                      onClick={() => triggerRelink(song)}
                      title="Passende Video-Datei öffnen und zusammen abspielen"
                    >
                      <Video size={15} />
                      + Video
                    </button>
                    <button
                      className="btn btn-sm btn-icon"
                      onClick={() => exportSongJson(song)}
                      title="Timeline als JSON exportieren (für public/songs/)"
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
          <strong>PC-Scan → Handy-App:</strong> Scanne Videos bequem am PC, klicke auf{' '}
          <em>Export</em> (Download-Symbol), lege die <code>.json</code> in{' '}
          <code>public/songs/</code> und führe <code>git push</code> aus. Danach erscheint der Song
          automatisch oben in deiner <strong>Song-Bibliothek</strong> und startet auf Android mit
          einem Tap – komplett ohne große <code>.mp4</code>-Dateien.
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
      <input
        ref={libraryVideoInputRef}
        type="file"
        accept="video/*"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f && pendingLibraryEntry) {
            onPlayLibrarySong(pendingLibraryEntry, f);
          }
          setPendingLibraryEntry(null);
          e.target.value = '';
        }}
      />
    </div>
  );
};
