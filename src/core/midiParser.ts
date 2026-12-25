import type { DetectedNote, PracticeEvent, SongData } from '../types';
import { assignHandsErgonomically, HAND_COLORS } from './handAssigner';

interface TempoEvent {
  tick: number;
  microsecondsPerQuarter: number;
}

interface RawMidiNote {
  trackIdx: number;
  channel: number;
  midi: number;
  startTick: number;
  endTick: number;
}

function readVarLen(view: DataView, pos: { offset: number }, maxOffset: number): number {
  let value = 0;
  for (let i = 0; i < 4; i++) {
    if (pos.offset >= maxOffset) break;
    const byte = view.getUint8(pos.offset++);
    value = (value << 7) | (byte & 0x7f);
    if ((byte & 0x80) === 0) break;
  }
  return value;
}

function readAscii(view: DataView, offset: number, length: number): string {
  let out = '';
  for (let i = 0; i < length; i++) {
    out += String.fromCharCode(view.getUint8(offset + i));
  }
  return out;
}

function buildTickToSeconds(tempoEvents: TempoEvent[], ticksPerQuarter: number): (tick: number) => number {
  const sorted = [...tempoEvents].sort((a, b) => a.tick - b.tick);
  // Deduplicate identical ticks (last tempo at same tick wins)
  const deduped: TempoEvent[] = [];
  for (const ev of sorted) {
    const prev = deduped[deduped.length - 1];
    if (prev && prev.tick === ev.tick) {
      prev.microsecondsPerQuarter = ev.microsecondsPerQuarter;
    } else {
      deduped.push({ ...ev });
    }
  }
  if (deduped.length === 0 || deduped[0].tick > 0) {
    deduped.unshift({ tick: 0, microsecondsPerQuarter: 500000 }); // default 120 BPM
  }

  const segments: Array<{ startTick: number; startSec: number; secPerTick: number }> = [];
  let accumSec = 0;
  for (let i = 0; i < deduped.length; i++) {
    const cur = deduped[i];
    const secPerTick = cur.microsecondsPerQuarter / 1_000_000 / ticksPerQuarter;
    segments.push({ startTick: cur.tick, startSec: accumSec, secPerTick });
    if (i + 1 < deduped.length) {
      accumSec += (deduped[i + 1].tick - cur.tick) * secPerTick;
    }
  }

  return (tick: number): number => {
    let segIdx = 0;
    for (let i = 1; i < segments.length; i++) {
      if (segments[i].startTick <= tick) segIdx = i;
      else break;
    }
    const seg = segments[segIdx];
    return seg.startSec + (tick - seg.startTick) * seg.secPerTick;
  };
}

/**
 * Parses a Standard MIDI File (SMF Format 0 or 1) into a playable PianoWait `SongData`
 * completely offline in pure TypeScript with zero dependencies.
 */
export function parseMidiBuffer(
  buffer: ArrayBuffer | Uint8Array,
  fallbackTitle = 'MIDI-Song',
  fingerprint?: string
): SongData {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  if (bytes.byteLength < 14 || readAscii(view, 0, 4) !== 'MThd') {
    throw new Error('Ungültige MIDI-Datei (fehlender MThd-Header).');
  }

  const headerLen = view.getUint32(4, false);
  const numTracks = view.getUint16(10, false);
  const division = view.getUint16(12, false);

  if ((division & 0x8000) !== 0) {
    throw new Error('SMPTE-MIDI-Zeitcode wird noch nicht unterstützt.');
  }
  const ticksPerQuarter = Math.max(1, division);

  const tempoEvents: TempoEvent[] = [];
  const rawNotes: RawMidiNote[] = [];
  let offset = 8 + headerLen;

  for (let trackIdx = 0; trackIdx < numTracks && offset + 8 <= bytes.byteLength; trackIdx++) {
    const chunkId = readAscii(view, offset, 4);
    const chunkLen = view.getUint32(offset + 4, false);
    const trackStart = offset + 8;
    const trackEnd = Math.min(bytes.byteLength, trackStart + chunkLen);
    offset = trackStart + chunkLen;

    if (chunkId !== 'MTrk') continue;

    const pos = { offset: trackStart };
    let tick = 0;
    let runningStatus = 0;
    const active = new Map<string, number[]>(); // `${channel}:${midi}` -> startTicks[]

    while (pos.offset < trackEnd) {
      const delta = readVarLen(view, pos, trackEnd);
      tick += delta;
      if (pos.offset >= trackEnd) break;

      let status = view.getUint8(pos.offset);
      if (status < 0x80) {
        // Running status: reuse previous channel voice status byte
        status = runningStatus;
      } else {
        pos.offset++;
        if (status < 0xf0) {
          runningStatus = status;
        }
      }

      if (status === 0xff) {
        // Meta event
        if (pos.offset >= trackEnd) break;
        const metaType = view.getUint8(pos.offset++);
        const len = readVarLen(view, pos, trackEnd);
        if (metaType === 0x51 && len === 3 && pos.offset + 3 <= trackEnd) {
          const mpq =
            (view.getUint8(pos.offset) << 16) |
            (view.getUint8(pos.offset + 1) << 8) |
            view.getUint8(pos.offset + 2);
          tempoEvents.push({ tick, microsecondsPerQuarter: Math.max(1000, mpq) });
        }
        pos.offset = Math.min(trackEnd, pos.offset + len);
      } else if (status === 0xf0 || status === 0xf7) {
        // SysEx event
        const len = readVarLen(view, pos, trackEnd);
        pos.offset = Math.min(trackEnd, pos.offset + len);
      } else {
        const msgType = status & 0xf0;
        const channel = status & 0x0f;

        if (msgType === 0x90 || msgType === 0x80) {
          if (pos.offset + 2 > trackEnd) break;
          const midi = view.getUint8(pos.offset++);
          const velocity = view.getUint8(pos.offset++);
          const key = `${channel}:${midi}`;

          if (msgType === 0x90 && velocity > 0) {
            const stack = active.get(key);
            if (stack) stack.push(tick);
            else active.set(key, [tick]);
          } else {
            const stack = active.get(key);
            if (stack && stack.length > 0) {
              const startTick = stack.shift()!;
              rawNotes.push({
                trackIdx,
                channel,
                midi,
                startTick,
                endTick: Math.max(startTick + 1, tick),
              });
            }
          }
        } else if (msgType === 0xc0 || msgType === 0xd0) {
          pos.offset = Math.min(trackEnd, pos.offset + 1);
        } else if (msgType === 0xa0 || msgType === 0xb0 || msgType === 0xe0) {
          pos.offset = Math.min(trackEnd, pos.offset + 2);
        } else {
          break;
        }
      }
    }

    // Close any hanging notes cleanly at end of track
    for (const [key, stack] of active.entries()) {
      const [chStr, midiStr] = key.split(':');
      for (const startTick of stack) {
        rawNotes.push({
          trackIdx,
          channel: Number(chStr),
          midi: Number(midiStr),
          startTick,
          endTick: Math.max(startTick + Math.round(ticksPerQuarter * 0.5), tick),
        });
      }
    }
  }

  // Prefer non-percussion notes (ignore MIDI channel 9 drums if melodic notes exist)
  const melodic = rawNotes.filter((n) => n.channel !== 9 && n.midi >= 21 && n.midi <= 108);
  const usable = melodic.length > 0 ? melodic : rawNotes.filter((n) => n.midi >= 21 && n.midi <= 108);

  if (usable.length === 0) {
    throw new Error('Keine spielbaren Klaviernoten in der MIDI-Datei gefunden.');
  }

  const tickToSec = buildTickToSeconds(tempoEvents, ticksPerQuarter);
  const converted = usable.map((n) => ({
    trackIdx: n.trackIdx,
    midi: n.midi,
    time: tickToSec(n.startTick),
    duration: Math.max(0.08, tickToSec(n.endTick) - tickToSec(n.startTick)),
  }));

  const minTime = Math.min(...converted.map((n) => n.time));
  const leadInSec = 1.2;
  const shifted = converted
    .map((n) => ({
      ...n,
      time: Number((n.time - minTime + leadInSec).toFixed(3)),
      duration: Number(n.duration.toFixed(3)),
    }))
    .sort((a, b) => a.time - b.time || a.midi - b.midi);

  // Check if the MIDI cleanly separates Left/Right into exactly 2 melodic tracks
  const trackMidis = new Map<number, number[]>();
  for (const n of shifted) {
    const arr = trackMidis.get(n.trackIdx);
    if (arr) arr.push(n.midi);
    else trackMidis.set(n.trackIdx, [n.midi]);
  }

  const hasTwoTracks = trackMidis.size === 2;
  const trackHandMap = new Map<number, 'left' | 'right'>();
  if (hasTwoTracks) {
    const entries = Array.from(trackMidis.entries()).map(([tIdx, midis]) => ({
      tIdx,
      mean: midis.reduce((s, m) => s + m, 0) / midis.length,
    }));
    entries.sort((a, b) => a.mean - b.mean);
    trackHandMap.set(entries[0].tIdx, 'left');
    trackHandMap.set(entries[1].tIdx, 'right');
  }

  const events: PracticeEvent[] = [];
  const chordWindowSec = 0.045;

  for (const n of shifted) {
    const hand: 'left' | 'right' = hasTwoTracks
      ? (trackHandMap.get(n.trackIdx) ?? (n.midi < 60 ? 'left' : 'right'))
      : n.midi < 60
        ? 'left'
        : 'right';

    const note: DetectedNote = {
      midi: n.midi,
      time: n.time,
      duration: n.duration,
      hand,
      color: HAND_COLORS[hand],
    };

    const current = events[events.length - 1];
    if (current && note.time - current.time <= chordWindowSec) {
      if (!current.notes.some((existing) => existing.midi === note.midi)) {
        current.notes.push(note);
        current.notes.sort((a, b) => a.midi - b.midi);
      }
    } else {
      events.push({
        id: events.length,
        time: note.time,
        notes: [note],
      });
    }
  }

  const finalEvents = hasTwoTracks
    ? events
    : assignHandsErgonomically(events, { recolorMonochrome: true });

  const lastEv = finalEvents[finalEvents.length - 1];
  const lastEnd = Math.max(...lastEv.notes.map((n) => n.time + n.duration));
  const duration = Number((lastEnd + 1.5).toFixed(2));

  return {
    version: 1,
    fingerprint: fingerprint ?? `midi::${fallbackTitle}::${bytes.byteLength}`,
    title: fallbackTitle,
    duration,
    calibration: {
      rect: { x: 0, y: 0.72, width: 1, height: 0.28 },
      startMidi: 21,
      endMidi: 108,
      scanMode: 'keys',
      whiteSampleYRatio: 0.8,
      blackSampleYRatio: 0.34,
      aboveOffsetRatio: 0.12,
      colorThreshold: 46,
      stepMs: 40,
      startTime: 0,
      endTime: duration,
    },
    events: finalEvents,
    createdAt: Date.now(),
  };
}
