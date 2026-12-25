import { describe, expect, it } from 'vitest';
import { parseMidiBuffer } from '../midiParser';
import { parseMusicXml, parseMxlBuffer } from '../musicXmlParser';

function writeVarLen(n: number): number[] {
  const bytes = [n & 0x7f];
  let v = n >>> 7;
  while (v > 0) {
    bytes.unshift((v & 0x7f) | 0x80);
    v >>>= 7;
  }
  return bytes;
}

function makeChunk(id: string, payload: number[]): number[] {
  const len = payload.length;
  return [
    id.charCodeAt(0),
    id.charCodeAt(1),
    id.charCodeAt(2),
    id.charCodeAt(3),
    (len >>> 24) & 0xff,
    (len >>> 16) & 0xff,
    (len >>> 8) & 0xff,
    len & 0xff,
    ...payload,
  ];
}

function buildTestTwoTrackMidi(): Uint8Array {
  // MThd: format 1, 3 tracks (tempo + RH + LH), 480 ticks/quarter
  const header = makeChunk('MThd', [0, 1, 0, 3, 0x01, 0xe0]);

  // Track 0: tempo = 120 BPM (500000 us/quarter = 0x07A120)
  const track0 = makeChunk('MTrk', [0, 0xff, 0x51, 0x03, 0x07, 0xa1, 0x20, 0, 0xff, 0x2f, 0x00]);

  // Track 1 (RH melody): E4(64) quarter, F4(65) quarter, G4(67) half — using Running Status + vel-0 note-off
  const track1 = makeChunk('MTrk', [
    0, 0x90, 64, 100,
    ...writeVarLen(480), 64, 0, // running status note-off
    0, 65, 100,
    ...writeVarLen(480), 65, 0,
    0, 67, 100,
    ...writeVarLen(960), 67, 0,
    0, 0xff, 0x2f, 0x00,
  ]);

  // Track 2 (LH chord): C3(48) + G3(55) whole note
  const track2 = makeChunk('MTrk', [
    0, 0x91, 48, 90,
    0, 55, 90,
    ...writeVarLen(1920), 48, 0,
    0, 55, 0,
    0, 0xff, 0x2f, 0x00,
  ]);

  return new Uint8Array([...header, ...track0, ...track1, ...track2]);
}

function buildStoredZip(files: Array<{ name: string; content: string }>): Uint8Array {
  const enc = new TextEncoder();
  const localParts: number[] = [];
  const centralParts: number[] = [];
  let offset = 0;

  const u16 = (v: number) => [v & 0xff, (v >>> 8) & 0xff];
  const u32 = (v: number) => [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff];

  for (const f of files) {
    const nameBytes = Array.from(enc.encode(f.name));
    const dataBytes = Array.from(enc.encode(f.content));

    const localHeader = [
      ...u32(0x04034b50),
      ...u16(20),
      ...u16(0),
      ...u16(0), // stored
      ...u16(0),
      ...u16(0),
      ...u32(0), // crc (unused by reader)
      ...u32(dataBytes.length),
      ...u32(dataBytes.length),
      ...u16(nameBytes.length),
      ...u16(0),
      ...nameBytes,
      ...dataBytes,
    ];
    localParts.push(...localHeader);

    const centralHeader = [
      ...u32(0x02014b50),
      ...u16(20),
      ...u16(20),
      ...u16(0),
      ...u16(0),
      ...u16(0),
      ...u16(0),
      ...u32(0),
      ...u32(dataBytes.length),
      ...u32(dataBytes.length),
      ...u16(nameBytes.length),
      ...u16(0),
      ...u16(0),
      ...u16(0),
      ...u16(0),
      ...u32(0),
      ...u32(offset),
      ...nameBytes,
    ];
    centralParts.push(...centralHeader);
    offset += localHeader.length;
  }

  const eocd = [
    ...u32(0x06054b50),
    ...u16(0),
    ...u16(0),
    ...u16(files.length),
    ...u16(files.length),
    ...u32(centralParts.length),
    ...u32(localParts.length),
    ...u16(0),
  ];

  return new Uint8Array([...localParts, ...centralParts, ...eocd]);
}

const SAMPLE_MUSIC_XML = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="3.1">
  <work><work-title>Test Prelude</work-title></work>
  <part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list>
  <part id="P1">
    <measure number="1">
      <attributes><divisions>2</divisions></attributes>
      <direction><sound tempo="120"/></direction>
      <note>
        <pitch><step>B</step><alter>-1</alter><octave>4</octave></pitch>
        <duration>2</duration>
        <tie type="start"/>
        <staff>1</staff>
      </note>
      <note>
        <pitch><step>B</step><alter>-1</alter><octave>4</octave></pitch>
        <duration>2</duration>
        <tie type="stop"/>
        <staff>1</staff>
      </note>
      <backup><duration>4</duration></backup>
      <note>
        <pitch><step>G</step><octave>3</octave></pitch>
        <duration>4</duration>
        <staff>2</staff>
      </note>
      <note>
        <chord/>
        <pitch><step>D</step><octave>4</octave></pitch>
        <duration>4</duration>
        <staff>2</staff>
      </note>
    </measure>
  </part>
</score-partwise>`;

describe('MIDI & MusicXML sheet music import', () => {
  it('parses a 2-track Format 1 MIDI with running status, velocity-0 note-offs, and exact hand split', () => {
    const midiBytes = buildTestTwoTrackMidi();
    const song = parseMidiBuffer(midiBytes, 'MIDI Test');

    expect(song.title).toBe('MIDI Test');
    expect(song.events).toHaveLength(3);

    // Event 0 (t=1.2s): LH chord C3(48)+G3(55) + RH melody E4(64)
    expect(song.events[0].time).toBeCloseTo(1.2, 3);
    expect(song.events[0].notes.map((n) => n.midi)).toEqual([48, 55, 64]);
    expect(song.events[0].notes.find((n) => n.midi === 48)?.hand).toBe('left');
    expect(song.events[0].notes.find((n) => n.midi === 55)?.hand).toBe('left');
    expect(song.events[0].notes.find((n) => n.midi === 64)?.hand).toBe('right');

    // Event 1 (t=1.7s, 1 beat @ 120 BPM = 0.5s later): F4(65)
    expect(song.events[1].time).toBeCloseTo(1.7, 3);
    expect(song.events[1].notes.map((n) => n.midi)).toEqual([65]);
    expect(song.events[1].notes[0].hand).toBe('right');

    // Event 2 (t=2.2s): G4(67) half note (1.0s)
    expect(song.events[2].time).toBeCloseTo(2.2, 3);
    expect(song.events[2].notes[0].duration).toBeCloseTo(1.0, 2);
  });

  it('parses two-staff MusicXML, merges ties, handles flats/chords/backup, and preserves hands', () => {
    const song = parseMusicXml(SAMPLE_MUSIC_XML);
    expect(song.title).toBe('Test Prelude');
    // Tied Bb4 merges into one note, grouped with LH G3+D4 chord -> 1 single event!
    expect(song.events).toHaveLength(1);
    const notes = song.events[0].notes;
    expect(notes.map((n) => n.midi)).toEqual([55, 62, 70]);
    expect(notes.find((n) => n.midi === 55)?.hand).toBe('left');
    expect(notes.find((n) => n.midi === 62)?.hand).toBe('left');
    expect(notes.find((n) => n.midi === 70)?.hand).toBe('right');
    // Tied Bb4 duration = 0.5s + 0.5s = 1.0s
    expect(notes.find((n) => n.midi === 70)?.duration).toBeCloseTo(1.0, 2);
  });

  it('extracts and parses a stored .mxl ZIP archive via META-INF/container.xml', async () => {
    const mxl = buildStoredZip([
      {
        name: 'META-INF/container.xml',
        content: `<container><rootfiles><rootfile full-path="score.musicxml"/></rootfiles></container>`,
      },
      {
        name: 'score.musicxml',
        content: SAMPLE_MUSIC_XML,
      },
    ]);

    const song = await parseMxlBuffer(mxl, 'Fallback Title');
    expect(song.title).toBe('Test Prelude');
    expect(song.events[0].notes.map((n) => n.midi)).toEqual([55, 62, 70]);
  });

  it('unrolls simple |: ... :| repeat barlines, preserves measure/beat metadata, and clears ties across backward jumps', () => {
    const repeatXml = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="3.1">
  <part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list>
  <part id="P1">
    <measure number="1">
      <attributes><divisions>1</divisions></attributes>
      <direction><sound tempo="120"/></direction>
      <note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration><staff>1</staff></note>
    </measure>
    <measure number="2">
      <barline location="left"><repeat direction="forward"/></barline>
      <note><pitch><step>D</step><octave>4</octave></pitch><duration>4</duration><staff>1</staff></note>
    </measure>
    <measure number="3">
      <note><pitch><step>E</step><octave>4</octave></pitch><duration>4</duration><tie type="start"/><staff>1</staff></note>
      <barline location="right"><repeat direction="backward"/></barline>
    </measure>
    <measure number="4">
      <note><pitch><step>F</step><octave>4</octave></pitch><duration>4</duration><staff>1</staff></note>
    </measure>
  </part>
</score-partwise>`;

    const song = parseMusicXml(repeatXml, 'Repeat Test');
    // Order: m0(C4), m1(D4), m2(E4), m1(D4), m2(E4), m3(F4)
    expect(song.events.map((e) => e.notes[0].midi)).toEqual([60, 62, 64, 62, 64, 65]);
    expect(song.events.map((e) => e.scoreMeasureIndex)).toEqual([0, 1, 2, 1, 2, 3]);
    expect(song.events.map((e) => e.scoreInMeasureWholeNotes)).toEqual([0, 0, 0, 0, 0, 0]);
    expect(song.events.map((e) => e.scoreWholeNotes)).toEqual([0, 1, 2, 3, 4, 5]);
    // Tie started at end of m2 must NOT swallow D4 or anything across the repeat jump
    expect(song.events[2].notes[0].duration).toBeCloseTo(2.0, 2);
    expect(song.events[4].notes[0].duration).toBeCloseTo(2.0, 2);
  });

  it('unrolls 1st and 2nd volta endings properly', () => {
    const voltaXml = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="3.1">
  <part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list>
  <part id="P1">
    <measure number="1">
      <attributes><divisions>1</divisions></attributes>
      <direction><sound tempo="120"/></direction>
      <barline location="left"><repeat direction="forward"/></barline>
      <note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration><staff>1</staff></note>
    </measure>
    <measure number="2">
      <barline location="left"><ending number="1" type="start"/></barline>
      <note><pitch><step>D</step><octave>4</octave></pitch><duration>4</duration><staff>1</staff></note>
      <barline location="right"><ending number="1" type="stop"/><repeat direction="backward"/></barline>
    </measure>
    <measure number="3">
      <barline location="left"><ending number="2" type="start"/></barline>
      <note><pitch><step>E</step><octave>4</octave></pitch><duration>4</duration><staff>1</staff></note>
      <barline location="right"><ending number="2" type="discontinue"/></barline>
    </measure>
    <measure number="4">
      <note><pitch><step>G</step><octave>4</octave></pitch><duration>4</duration><staff>1</staff></note>
    </measure>
  </part>
</score-partwise>`;

    const song = parseMusicXml(voltaXml, 'Volta Test');
    // Pass 1: m0(C4), m1(D4); Pass 2: m0(C4), m2(E4), m3(G4)
    expect(song.events.map((e) => e.notes[0].midi)).toEqual([60, 62, 60, 64, 67]);
    expect(song.events.map((e) => e.scoreMeasureIndex)).toEqual([0, 1, 0, 2, 3]);
    expect(song.events.map((e) => e.scoreWholeNotes)).toEqual([0, 1, 2, 3, 4]);
  });
});
