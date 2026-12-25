import type { LibrarySongEntry, SongData } from '../types';
import { parseMidiBuffer } from './midiParser';
import { parseMusicXml, parseMxlBuffer } from './musicXmlParser';
import { parseSongJson } from './storage';

const VALID_FORMATS = new Set(['json', 'midi', 'musicxml', 'mxl']);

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

    const format =
      typeof obj.format === 'string' && VALID_FORMATS.has(obj.format)
        ? (obj.format as LibrarySongEntry['format'])
        : undefined;

    entries.push({
      file: obj.file,
      title: obj.title,
      ...(format ? { format } : {}),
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

  const lower = entry.file.toLowerCase();
  const fingerprint = `github::${entry.file}`;

  if (entry.format === 'midi' || lower.endsWith('.mid') || lower.endsWith('.midi')) {
    const buf = await response.arrayBuffer();
    return parseMidiBuffer(buf, entry.title, fingerprint);
  }

  if (entry.format === 'mxl' || lower.endsWith('.mxl')) {
    const buf = await response.arrayBuffer();
    return parseMxlBuffer(buf, entry.title, fingerprint);
  }

  if (entry.format === 'musicxml' || lower.endsWith('.musicxml') || lower.endsWith('.xml')) {
    const text = await response.text();
    return parseMusicXml(text, entry.title, fingerprint);
  }

  const text = await response.text();
  const parsed = parseSongJson(text);
  return {
    ...parsed,
    fingerprint: parsed.fingerprint || fingerprint,
    title: parsed.title || entry.title,
  };
}
