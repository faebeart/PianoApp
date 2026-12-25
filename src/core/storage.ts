import type { PracticeSettings, SongData } from '../types';

const DB_NAME = 'pianowait-db';
const DB_VERSION = 1;
const STORE_SONGS = 'songs';
const SETTINGS_KEY = 'pianowait_settings_v3';

export const DEFAULT_PRACTICE_SETTINGS: PracticeSettings = {
  sensitivityDb: 12,
  noiseGateDb: -68,
  toleranceMode: 'balanced',
  octaveFlexible: false,
  muteVideoInWaitMode: true,
  stepBackCount: 10,
  playbackRate: 1.0,
  handFilter: 'both',
  waitModeEnabled: true,
  showSheetMusic: true,
};

export function buildFileFingerprint(file: File): string {
  return `${file.name}::${file.size}::${file.lastModified}`;
}

export function stripVideoExtension(filename: string): string {
  return filename.replace(/\.(mp4|webm|mov|m4v|mkv|ogv)$/i, '');
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB ist nicht verfügbar.'));
      return;
    }

    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_SONGS)) {
        db.createObjectStore(STORE_SONGS, { keyPath: 'fingerprint' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Datenbankfehler'));
  });
}

export async function saveSong(song: SongData): Promise<void> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_SONGS, 'readwrite');
    tx.objectStore(STORE_SONGS).put(song);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error('Song konnte nicht gespeichert werden.'));
    };
  });
}

export async function getSong(fingerprint: string): Promise<SongData | null> {
  try {
    const db = await openDatabase();
    return new Promise((resolve) => {
      const tx = db.transaction(STORE_SONGS, 'readonly');
      const req = tx.objectStore(STORE_SONGS).get(fingerprint);
      req.onsuccess = () => {
        db.close();
        resolve((req.result as SongData) ?? null);
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    });
  } catch {
    return null;
  }
}

export async function listSongs(): Promise<SongData[]> {
  try {
    const db = await openDatabase();
    return new Promise((resolve) => {
      const tx = db.transaction(STORE_SONGS, 'readonly');
      const req = tx.objectStore(STORE_SONGS).getAll();
      req.onsuccess = () => {
        db.close();
        const songs = ((req.result as SongData[]) ?? []).sort((a, b) => b.createdAt - a.createdAt);
        resolve(songs);
      };
      req.onerror = () => {
        db.close();
        resolve([]);
      };
    });
  } catch {
    return [];
  }
}

export async function deleteSong(fingerprint: string): Promise<void> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_SONGS, 'readwrite');
    tx.objectStore(STORE_SONGS).delete(fingerprint);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error('Eintrag konnte nicht gelöscht werden.'));
    };
  });
}

export function loadSettings(): PracticeSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_PRACTICE_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<PracticeSettings>;
    return {
      ...DEFAULT_PRACTICE_SETTINGS,
      ...parsed,
    };
  } catch {
    return { ...DEFAULT_PRACTICE_SETTINGS };
  }
}

export function saveSettings(settings: PracticeSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota errors.
  }
}

export function exportSongJson(song: SongData): void {
  const json = JSON.stringify(song, null, 2);
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const safeName = song.title.replace(/[^\p{L}\p{N}_-]+/gu, '_').slice(0, 60) || 'pianowait-song';
  a.href = url;
  a.download = `${safeName}.pianowait.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function parseSongJson(text: string): SongData {
  const data = JSON.parse(text) as Partial<SongData>;
  if (!data || !Array.isArray(data.events) || typeof data.title !== 'string') {
    throw new Error('Ungültiges PianoWait-JSON-Format.');
  }

  const events = data.events
    .filter((ev) => ev && typeof ev.time === 'number' && Array.isArray(ev.notes))
    .map((ev, idx) => ({
      id: idx,
      time: ev.time,
      notes: ev.notes
        .filter((n) => n && typeof n.midi === 'number')
        .map((n) => ({
          midi: n.midi,
          time: typeof n.time === 'number' ? n.time : ev.time,
          duration: typeof n.duration === 'number' ? n.duration : 0.25,
          hand: (n.hand === 'left' ? 'left' : 'right') as 'left' | 'right',
          color: typeof n.color === 'string' ? n.color : n.hand === 'left' ? '#a78bfa' : '#38bdf8',
        })),
    }))
    .filter((ev) => ev.notes.length > 0);

  return {
    version: 1,
    fingerprint: typeof data.fingerprint === 'string' ? data.fingerprint : `import::${Date.now()}`,
    title: data.title,
    duration: typeof data.duration === 'number' ? data.duration : (events[events.length - 1]?.time ?? 0) + 2,
    calibration: data.calibration ?? {
      rect: { x: 0, y: 0.78, width: 1, height: 0.22 },
      startMidi: 21,
      endMidi: 108,
      scanMode: 'keys',
      whiteSampleYRatio: 0.8,
      blackSampleYRatio: 0.34,
      aboveOffsetRatio: 0.12,
      colorThreshold: 48,
      stepMs: 40,
      startTime: 0,
      endTime: 0,
    },
    events,
    ...(typeof data.musicXml === 'string' && data.musicXml.trim() ? { musicXml: data.musicXml } : {}),
    createdAt: typeof data.createdAt === 'number' ? data.createdAt : Date.now(),
  };
}
