import type { LibrarySongEntry, SongData } from '../types';
import { parseSongJson } from './storage';

/**
 * Validates and extracts song entries from the parsed `public/songs/index.json` payload.
 */
export function parseSongLibraryIndex(raw: unknown): LibrarySongEntry[] {
  if (!raw || typeof raw !== 'object') return [];
  const songsRaw = (raw as { songs?: unknown }).songs;
  if (!Array.isArray(songsRaw)) return [];

  const entries: LibrarySongEntry[] = [];
  for (const item of songsRaw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Partial<LibrarySongEntry>;
    if (typeof obj.file !== 'string' || !obj.file.trim()) continue;
    if (typeof obj.title !== 'string' || !obj.title.trim()) continue;
    // Basic path traversal guard
    if (obj.file.includes('..') || obj.file.includes('/') || obj.file.includes('\\')) continue;

    entries.push({
      file: obj.file,
      title: obj.title,
      duration: typeof obj.duration === 'number' && Number.isFinite(obj.duration) ? obj.duration : 0,
      eventCount: typeof obj.eventCount === 'number' && Number.isFinite(obj.eventCount) ? obj.eventCount : 0,
      noteCount: typeof obj.noteCount === 'number' && Number.isFinite(obj.noteCount) ? obj.noteCount : 0,
      createdAt: typeof obj.createdAt === 'number' && Number.isFinite(obj.createdAt) ? obj.createdAt : 0,
    });
  }

  return entries;
}

export async function fetchLibraryIndex(): Promise<LibrarySongEntry[]> {
  try {
    const response = await fetch('./songs/index.json', { cache: 'no-cache' });
    if (!response.ok) return [];
    const raw: unknown = await response.json();
    return parseSongLibraryIndex(raw);
  } catch {
    return [];
  }
}

export async function fetchLibrarySong(entry: LibrarySongEntry): Promise<SongData> {
  const response = await fetch(`./songs/${encodeURIComponent(entry.file)}`, {
    cache: 'no-cache',
  });
  if (!response.ok) {
    throw new Error(`Song „${entry.title}“ konnte nicht geladen werden (${response.status}).`);
  }
  const text = await response.text();
  const parsed = parseSongJson(text);
  return {
    ...parsed,
    fingerprint: parsed.fingerprint || `github::${entry.file}`,
    title: parsed.title || entry.title,
  };
}
