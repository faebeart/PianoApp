import type { SongData } from '../types';
import { parseMidiBuffer } from './midiParser';
import { parseMusicXml, parseMxlBuffer } from './musicXmlParser';
import { buildFileFingerprint, parseSongJson } from './storage';

function stripSheetExtension(filename: string): string {
  return filename
    .replace(/\.(pianowait\.json|json|midi|mid|musicxml|mxl|xml)$/i, '')
    .replace(/[_-]+/g, ' ')
    .trim();
}

/**
 * Imports any supported PianoWait timeline or sheet music file (`.json`, `.mid`, `.midi`,
 * `.musicxml`, `.xml`, `.mxl`) completely offline in the browser.
 */
export async function importSongFile(file: File): Promise<SongData> {
  const lower = file.name.toLowerCase();
  const baseTitle = stripSheetExtension(file.name) || 'Importierter Song';
  const fingerprint = buildFileFingerprint(file);

  if (lower.endsWith('.json')) {
    const text = await file.text();
    return parseSongJson(text);
  }

  if (lower.endsWith('.mid') || lower.endsWith('.midi')) {
    const buf = await file.arrayBuffer();
    return parseMidiBuffer(buf, baseTitle, fingerprint);
  }

  if (lower.endsWith('.mxl')) {
    const buf = await file.arrayBuffer();
    return parseMxlBuffer(buf, baseTitle, fingerprint);
  }

  if (lower.endsWith('.musicxml') || lower.endsWith('.xml')) {
    const text = await file.text();
    return parseMusicXml(text, baseTitle, fingerprint);
  }

  if (lower.endsWith('.pdf')) {
    throw new Error(
      'PDF-Noten können nicht direkt exakt gelesen werden. Öffne das PDF kostenlos in MuseScore (oder PlayScore 2 / Audiveris), exportiere es als .musicxml oder .mid und lade diese Datei hier hoch.'
    );
  }

  throw new Error(
    'Nicht unterstütztes Dateiformat. Unterstützt werden: .mid, .midi, .musicxml, .xml, .mxl und .json.'
  );
}
