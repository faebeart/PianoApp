import fs from 'node:fs';
import path from 'node:path';

const songsDir = path.resolve('public', 'songs');
fs.mkdirSync(songsDir, { recursive: true });

function prettifyFilename(filename) {
  return filename
    .replace(/\.(pianowait\.json|json|midi|mid|musicxml|mxl|xml)$/i, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function detectFormat(filename) {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.json') && lower !== 'index.json') return 'json';
  if (lower.endsWith('.mid') || lower.endsWith('.midi')) return 'midi';
  if (lower.endsWith('.mxl')) return 'mxl';
  if (lower.endsWith('.musicxml') || lower.endsWith('.xml')) return 'musicxml';
  return null;
}

const files = fs
  .readdirSync(songsDir)
  .filter((name) => detectFormat(name) !== null)
  .sort((a, b) => a.localeCompare(b, 'de'));

const songs = [];

for (const file of files) {
  const fullPath = path.join(songsDir, file);
  const format = detectFormat(file);
  const mtimeMs = Math.round(fs.statSync(fullPath).mtimeMs);

  try {
    if (format === 'json') {
      const raw = fs.readFileSync(fullPath, 'utf8');
      const data = JSON.parse(raw);
      if (!data || typeof data.title !== 'string' || !Array.isArray(data.events)) {
        console.warn(`[songs:index] Skipping invalid song file: ${file}`);
        continue;
      }

      let noteCount = 0;
      let lastTime = 0;
      for (const ev of data.events) {
        if (ev && typeof ev.time === 'number' && ev.time > lastTime) {
          lastTime = ev.time;
        }
        if (ev && Array.isArray(ev.notes)) {
          noteCount += ev.notes.length;
        }
      }

      songs.push({
        file,
        title: data.title,
        format: 'json',
        duration: typeof data.duration === 'number' && data.duration > 0 ? data.duration : lastTime + 2,
        eventCount: data.events.length,
        noteCount,
        createdAt: typeof data.createdAt === 'number' ? data.createdAt : mtimeMs,
      });
    } else if (format === 'musicxml') {
      const raw = fs.readFileSync(fullPath, 'utf8');
      const workMatch = /<work-title[^>]*>([\s\S]*?)<\/work-title>/i.exec(raw);
      const movMatch = /<movement-title[^>]*>([\s\S]*?)<\/movement-title>/i.exec(raw);
      const title = (workMatch?.[1] || movMatch?.[1] || '').trim() || prettifyFilename(file);
      songs.push({
        file,
        title,
        format: 'musicxml',
        duration: 0,
        eventCount: 0,
        noteCount: 0,
        createdAt: mtimeMs,
      });
    } else {
      songs.push({
        file,
        title: prettifyFilename(file),
        format,
        duration: 0,
        eventCount: 0,
        noteCount: 0,
        createdAt: mtimeMs,
      });
    }
  } catch (err) {
    console.warn(`[songs:index] Failed to parse ${file}:`, err instanceof Error ? err.message : err);
  }
}

songs.sort((a, b) => a.title.localeCompare(b.title, 'de'));

const indexPayload = {
  version: 1,
  generatedAt: Date.now(),
  songs,
};

const indexPath = path.join(songsDir, 'index.json');
fs.writeFileSync(indexPath, JSON.stringify(indexPayload, null, 2) + '\n', 'utf8');
console.log(`[songs:index] Indexed ${songs.length} song(s) -> ${indexPath}`);
