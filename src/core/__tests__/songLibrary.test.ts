import { describe, expect, it } from 'vitest';
import starterSong from '../../../public/songs/fuer-elise-anfang.pianowait.json';
import libraryIndex from '../../../public/songs/index.json';
import { parseSongLibraryIndex } from '../songLibrary';
import { parseSongJson } from '../storage';

describe('songLibrary', () => {
  it('parses valid index entries and rejects malformed or unsafe paths', () => {
    const entries = parseSongLibraryIndex({
      version: 1,
      songs: [
        {
          file: 'my-song.pianowait.json',
          title: 'My Song',
          duration: 42.5,
          eventCount: 20,
          noteCount: 35,
          createdAt: 1700000000000,
        },
        { file: '../secret.json', title: 'Bad Traversal' },
        { file: 'sub/dir.json', title: 'Bad Slash' },
        { file: '', title: 'Empty File' },
        null,
      ],
    });

    expect(entries).toHaveLength(1);
    expect(entries[0]).toEqual({
      file: 'my-song.pianowait.json',
      title: 'My Song',
      duration: 42.5,
      eventCount: 20,
      noteCount: 35,
      createdAt: 1700000000000,
    });

    expect(parseSongLibraryIndex(null)).toEqual([]);
    expect(parseSongLibraryIndex({})).toEqual([]);
  });

  it('starter song and generated index.json in public/songs/ are valid', () => {
    const song = parseSongJson(JSON.stringify(starterSong));
    expect(song.title).toContain('Für Elise');
    expect(song.events.length).toBeGreaterThanOrEqual(30);

    const entries = parseSongLibraryIndex(libraryIndex);
    expect(entries.some((e) => e.file === 'fuer-elise-anfang.pianowait.json')).toBe(true);
  });
});
