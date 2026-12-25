import fs from 'node:fs';
import path from 'node:path';

const songsDir = path.resolve('public', 'songs');
fs.mkdirSync(songsDir, { recursive: true });

const files = fs
  .readdirSync(songsDir)
  .filter((name) => name.toLowerCase().endsWith('.json') && name !== 'index.json')
  .sort((a, b) => a.localeCompare(b, 'de'));

const songs = [];

for (const file of files) {
  const fullPath = path.join(songsDir, file);
  try {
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
      duration: typeof data.duration === 'number' && data.duration > 0 ? data.duration : lastTime + 2,
      eventCount: data.events.length,
      noteCount,
      createdAt: typeof data.createdAt === 'number' ? data.createdAt : Math.round(fs.statSync(fullPath).mtimeMs),
    });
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
