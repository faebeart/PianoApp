import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Download, Eraser, Hand, Pin, RefreshCw, X } from 'lucide-react';
import type { PracticeEvent, SongData } from '../types';
import {
  assignHandsErgonomically,
  HAND_COLORS,
  makeNoteAnchorKey,
} from '../core/handAssigner';
import { detectAccidentalPreference, midiToStaffNote } from '../core/notation';
import { formatTime } from '../core/music';
import { exportSongJson } from '../core/storage';

interface HandEditorModalProps {
  song: SongData;
  currentIndex: number;
  onSave: (updatedSong: SongData) => void;
  onClose: () => void;
}

export const HandEditorModal: React.FC<HandEditorModalProps> = ({
  song,
  currentIndex,
  onSave,
  onClose,
}) => {
  const [workingEvents, setWorkingEvents] = useState<PracticeEvent[]>(() =>
    song.events.map((ev) => ({
      ...ev,
      notes: ev.notes.map((n) => ({ ...n })),
    }))
  );
  const [anchors, setAnchors] = useState<Map<string, 'left' | 'right'>>(() => new Map());
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const activeRowRef = useRef<HTMLDivElement>(null);

  const pref = useMemo(() => detectAccidentalPreference(workingEvents), [workingEvents]);

  useEffect(() => {
    activeRowRef.current?.scrollIntoView({ block: 'center' });
  }, []);

  const handleToggleNoteHand = (eventId: number, midi: number) => {
    const key = makeNoteAnchorKey(eventId, midi);
    let flippedTo: 'left' | 'right' = 'left';

    setWorkingEvents((prev) =>
      prev.map((ev) => {
        if (ev.id !== eventId) return ev;
        return {
          ...ev,
          notes: ev.notes.map((n) => {
            if (n.midi !== midi) return n;
            flippedTo = n.hand === 'left' ? 'right' : 'left';
            return { ...n, hand: flippedTo, color: HAND_COLORS[flippedTo] };
          }),
        };
      })
    );

    setAnchors((prev) => {
      const next = new Map(prev);
      next.set(key, flippedTo);
      return next;
    });
    setStatusMsg(null);
  };

  const handleReguess = () => {
    const recomputed = assignHandsErgonomically(workingEvents, {
      anchors,
      recolorMonochrome: true,
    });

    let changedCount = 0;
    for (let i = 0; i < recomputed.length; i++) {
      const oldEv = workingEvents[i];
      const newEv = recomputed[i];
      for (const newNote of newEv.notes) {
        const oldNote = oldEv.notes.find((n) => n.midi === newNote.midi);
        if (oldNote && oldNote.hand !== newNote.hand) {
          changedCount++;
        }
      }
    }

    setWorkingEvents(recomputed);
    setStatusMsg(
      changedCount > 0
        ? `Neu berechnet: ${changedCount} Note(n) angepasst (deine ${anchors.size} Anker blieben fixiert).`
        : `Bereits optimal (${anchors.size} Anker fixiert).`
    );
  };

  const handleClearAnchors = () => {
    setAnchors(new Map());
    setStatusMsg('Alle manuellen Anker entfernt.');
  };

  const buildUpdatedSong = (): SongData => ({
    ...song,
    events: workingEvents,
  });

  const handleSave = () => {
    onSave(buildUpdatedSong());
    onClose();
  };

  const handleExport = () => {
    exportSongJson(buildUpdatedSong());
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card hand-editor-modal"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
      >
        <div className="modal-header">
          <h3>
            <Hand size={18} />
            Linke / Rechte Hand korrigieren
          </h3>
          <button className="btn btn-sm btn-icon btn-ghost" onClick={onClose} aria-label="Schließen">
            <X size={18} />
          </button>
        </div>

        <div className="setting-hint">
          Tippe einzelne Noten an, um sie zwischen <strong style={{ color: 'var(--violet)' }}>Links (L)</strong>{' '}
          und <strong style={{ color: 'var(--cyan)' }}>Rechts (R)</strong> umzuschalten &amp; zu
          fixieren. Danach berechnet <strong>„Rest neu berechnen“</strong> das ganze Stück automatisch neu.
        </div>

        <div className="hand-editor-toolbar">
          <button className="btn btn-sm btn-primary" onClick={handleReguess}>
            <RefreshCw size={15} />
            Rest neu berechnen
          </button>
          <button
            className="btn btn-sm"
            onClick={handleClearAnchors}
            disabled={anchors.size === 0}
          >
            <Eraser size={15} />
            Anker ({anchors.size})
          </button>
          <button className="btn btn-sm" onClick={handleExport} title="Aktualisiertes JSON herunterladen">
            <Download size={15} />
            JSON
          </button>
        </div>

        {statusMsg && <div className="hand-editor-status">{statusMsg}</div>}

        <div className="hand-editor-list">
          {workingEvents.map((ev, idx) => {
            const isCurrent = idx === currentIndex;
            return (
              <div
                key={ev.id}
                ref={isCurrent ? activeRowRef : undefined}
                className={`hand-editor-row${isCurrent ? ' current' : ''}`}
              >
                <div className="hand-editor-meta">
                  <span className="hand-editor-idx">#{idx + 1}</span>
                  <span className="hand-editor-time">{formatTime(ev.time)}</span>
                </div>
                <div className="hand-editor-notes">
                  {ev.notes.map((n) => {
                    const key = makeNoteAnchorKey(ev.id, n.midi);
                    const isPinned = anchors.has(key);
                    const label = midiToStaffNote(n.midi, pref).label;
                    return (
                      <button
                        key={n.midi}
                        type="button"
                        className={`hand-note-pill ${n.hand}${isPinned ? ' pinned' : ''}`}
                        onClick={() => handleToggleNoteHand(ev.id, n.midi)}
                        title="Tippen zum Umschalten zwischen Links und Rechts"
                      >
                        <span className="hand-tag">{n.hand === 'left' ? 'L' : 'R'}</span>
                        <span>{label}</span>
                        {isPinned && <Pin size={11} />}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button className="btn btn-sm" onClick={onClose}>
            Abbrechen
          </button>
          <button className="btn btn-sm btn-emerald" onClick={handleSave}>
            <Check size={16} />
            Speichern
          </button>
        </div>
      </div>
    </div>
  );
};
