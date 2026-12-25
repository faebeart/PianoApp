import type { DetectedNote, PracticeEvent, SongData } from '../types';
import { assignHandsErgonomically, HAND_COLORS } from './handAssigner';
import { extractTextFileFromZip } from './zipReader';

interface XmlNode {
  tag: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  text: string;
}

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
}

function parseAttributes(attrStr: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(attrStr)) !== null) {
    attrs[m[1]] = decodeXmlEntities(m[2] ?? m[3] ?? '');
  }
  return attrs;
}

/**
 * Lightweight pure-TS XML parser (zero DOM dependency, works identically in browser & Node/Vitest).
 */
function parseXmlTree(xml: string): XmlNode | null {
  const cleaned = xml
    .replace(/^\uFEFF/, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<\?[\s\S]*?\?>/g, '')
    .replace(/<!DOCTYPE[\s\S]*?>/gi, '');

  const stack: XmlNode[] = [];
  let root: XmlNode | null = null;
  const tagRe = /<(\/)?([A-Za-z_][\w:.-]*)([\s\S]*?)(\/)?>/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = tagRe.exec(cleaned)) !== null) {
    if (match.index > lastIndex && stack.length > 0) {
      const txt = cleaned.slice(lastIndex, match.index);
      if (txt.trim()) {
        stack[stack.length - 1].text += decodeXmlEntities(txt);
      }
    }
    lastIndex = tagRe.lastIndex;

    const isClose = match[1] === '/';
    const tag = match[2];
    const attrStr = match[3] ?? '';
    const isSelfClose = match[4] === '/';

    if (isClose) {
      if (stack.length > 0 && stack[stack.length - 1].tag === tag) {
        stack.pop();
      } else {
        // Recover cleanly from minor nesting mismatches
        const idx = stack.map((n) => n.tag).lastIndexOf(tag);
        if (idx >= 0) stack.splice(idx);
      }
    } else {
      const node: XmlNode = {
        tag,
        attrs: parseAttributes(attrStr),
        children: [],
        text: '',
      };
      if (stack.length > 0) {
        stack[stack.length - 1].children.push(node);
      } else if (!root) {
        root = node;
      }
      if (!isSelfClose) {
        stack.push(node);
      }
    }
  }

  return root;
}

function findChild(node: XmlNode, tag: string): XmlNode | undefined {
  return node.children.find((c) => c.tag === tag);
}

function findChildren(node: XmlNode, tag: string): XmlNode[] {
  return node.children.filter((c) => c.tag === tag);
}

function childText(node: XmlNode, tag: string): string {
  return findChild(node, tag)?.text.trim() ?? '';
}

const STEP_TO_SEMITONE: Record<string, number> = {
  C: 0,
  D: 2,
  E: 4,
  F: 5,
  G: 7,
  A: 9,
  B: 11,
};

interface ParsedXmlNote {
  midi: number;
  time: number;
  duration: number;
  staff: number | null;
  partIdx: number;
}

function extractTempoFromMeasureChild(node: XmlNode): number | null {
  if (node.tag === 'sound' && node.attrs.tempo) {
    const val = Number(node.attrs.tempo);
    if (Number.isFinite(val) && val > 10 && val < 400) return val;
  }
  if (node.tag === 'direction') {
    const sound = findChild(node, 'sound');
    if (sound?.attrs.tempo) {
      const val = Number(sound.attrs.tempo);
      if (Number.isFinite(val) && val > 10 && val < 400) return val;
    }
    const dirType = findChild(node, 'direction-type');
    const metronome = dirType ? findChild(dirType, 'metronome') : undefined;
    const perMinute = metronome ? Number(childText(metronome, 'per-minute')) : NaN;
    if (Number.isFinite(perMinute) && perMinute > 10 && perMinute < 400) {
      return perMinute;
    }
  }
  return null;
}

/**
 * Parses an uncompressed MusicXML (`<score-partwise>`) document into a PianoWait `SongData`.
 * Preserves exact Right Hand (`staff 1`) / Left Hand (`staff 2`) assignments and merges tied notes.
 */
export function parseMusicXml(
  xmlText: string,
  fallbackTitle = 'MusicXML-Song',
  fingerprint?: string
): SongData {
  const root = parseXmlTree(xmlText);
  if (!root || (root.tag !== 'score-partwise' && root.tag !== 'score-timewise')) {
    throw new Error('Ungültige MusicXML-Datei (erwarte <score-partwise>).');
  }

  const workNode = findChild(root, 'work');
  const extractedTitle =
    (workNode ? childText(workNode, 'work-title') : '') || childText(root, 'movement-title');
  const title = extractedTitle || fallbackTitle;

  const parts = findChildren(root, 'part');
  if (parts.length === 0) {
    throw new Error('Keine Noten-Stimmen (<part>) in der MusicXML-Datei gefunden.');
  }

  const parsedNotes: ParsedXmlNote[] = [];
  let hasExplicitStaffs = false;
  const distinctStaffs = new Set<number>();

  // Global tempo map keyed by approximate beat/time? Track per part using shared measure-start BPM.
  const measureBpm = new Map<number, number>();

  for (let partIdx = 0; partIdx < parts.length; partIdx++) {
    const part = parts[partIdx];
    const measures = findChildren(part, 'measure');
    let divisions = 1;
    let bpm = 120;
    let measureStartSec = 0;
    let cursorSec = 0;
    let lastNoteStartSec = 0;
    const openTies = new Map<string, ParsedXmlNote>(); // `${staff}:${midi}` -> note

    for (let mIdx = 0; mIdx < measures.length; mIdx++) {
      const measure = measures[mIdx];
      if (measureBpm.has(mIdx)) {
        bpm = measureBpm.get(mIdx)!;
      }

      cursorSec = measureStartSec;
      lastNoteStartSec = measureStartSec;
      let maxMeasureEndSec = measureStartSec;

      for (const child of measure.children) {
        if (child.tag === 'attributes') {
          const divStr = childText(child, 'divisions');
          if (divStr) {
            const d = Number(divStr);
            if (Number.isFinite(d) && d > 0) divisions = d;
          }
          continue;
        }

        const newTempo = extractTempoFromMeasureChild(child);
        if (newTempo !== null) {
          bpm = newTempo;
          if (!measureBpm.has(mIdx)) measureBpm.set(mIdx, newTempo);
        }

        const secPerDiv = 60 / bpm / divisions;

        if (child.tag === 'backup') {
          const dur = Number(childText(child, 'duration')) || 0;
          cursorSec = Math.max(measureStartSec, cursorSec - dur * secPerDiv);
          continue;
        }

        if (child.tag === 'forward') {
          const dur = Number(childText(child, 'duration')) || 0;
          cursorSec += dur * secPerDiv;
          if (cursorSec > maxMeasureEndSec) maxMeasureEndSec = cursorSec;
          continue;
        }

        if (child.tag === 'note') {
          // Ignore grace notes for timing cursor
          if (findChild(child, 'grace')) continue;

          const durVal = Number(childText(child, 'duration')) || 0;
          const durSec = Math.max(0, durVal * secPerDiv);
          const isChord = Boolean(findChild(child, 'chord'));
          const isRest = Boolean(findChild(child, 'rest'));
          const startSec = isChord ? lastNoteStartSec : cursorSec;

          if (!isRest) {
            const pitchNode = findChild(child, 'pitch');
            if (pitchNode) {
              const step = childText(pitchNode, 'step').toUpperCase();
              const alter = Number(childText(pitchNode, 'alter')) || 0;
              const octave = Number(childText(pitchNode, 'octave'));
              const base = STEP_TO_SEMITONE[step];

              if (base !== undefined && Number.isFinite(octave)) {
                const midi = Math.round((octave + 1) * 12 + base + alter);
                if (midi >= 21 && midi <= 108) {
                  const staffStr = childText(child, 'staff');
                  const staff = staffStr ? Number(staffStr) : null;
                  if (staff !== null && Number.isFinite(staff)) {
                    distinctStaffs.add(staff);
                  }

                  const tieTypes = findChildren(child, 'tie').map((t) => t.attrs.type);
                  const isTieStop = tieTypes.includes('stop');
                  const isTieStart = tieTypes.includes('start');
                  const tieKey = `${staff ?? 0}:${midi}`;

                  if (isTieStop && openTies.has(tieKey)) {
                    const prev = openTies.get(tieKey)!;
                    prev.duration += Math.max(0.05, durSec);
                    if (!isTieStart) {
                      openTies.delete(tieKey);
                    }
                  } else {
                    const item: ParsedXmlNote = {
                      midi,
                      time: startSec,
                      duration: Math.max(0.08, durSec),
                      staff,
                      partIdx,
                    };
                    parsedNotes.push(item);
                    if (isTieStart) {
                      openTies.set(tieKey, item);
                    }
                  }
                }
              }
            }
          }

          if (!isChord) {
            lastNoteStartSec = cursorSec;
            cursorSec += durSec;
            if (cursorSec > maxMeasureEndSec) maxMeasureEndSec = cursorSec;
          }
        }
      }

      measureStartSec = Math.max(measureStartSec, maxMeasureEndSec);
    }
  }

  if (parsedNotes.length === 0) {
    throw new Error('Keine spielbaren Noten in der MusicXML-Datei gefunden.');
  }

  hasExplicitStaffs = distinctStaffs.has(1) && distinctStaffs.has(2);
  const useTwoPartsAsHands = !hasExplicitStaffs && parts.length === 2;

  const partHandMap = new Map<number, 'left' | 'right'>();
  if (useTwoPartsAsHands) {
    const p0 = parsedNotes.filter((n) => n.partIdx === 0);
    const p1 = parsedNotes.filter((n) => n.partIdx === 1);
    const mean0 = p0.reduce((s, n) => s + n.midi, 0) / Math.max(1, p0.length);
    const mean1 = p1.reduce((s, n) => s + n.midi, 0) / Math.max(1, p1.length);
    partHandMap.set(0, mean0 >= mean1 ? 'right' : 'left');
    partHandMap.set(1, mean0 >= mean1 ? 'left' : 'right');
  }

  const minTime = Math.min(...parsedNotes.map((n) => n.time));
  const leadInSec = 1.2;
  const shifted = parsedNotes
    .map((n) => ({
      ...n,
      time: Number((n.time - minTime + leadInSec).toFixed(3)),
      duration: Number(n.duration.toFixed(3)),
    }))
    .sort((a, b) => a.time - b.time || a.midi - b.midi);

  const events: PracticeEvent[] = [];
  const chordWindowSec = 0.03;

  for (const n of shifted) {
    let hand: 'left' | 'right' = n.midi < 60 ? 'left' : 'right';
    if (hasExplicitStaffs && n.staff !== null) {
      hand = n.staff >= 2 ? 'left' : 'right';
    } else if (useTwoPartsAsHands) {
      hand = partHandMap.get(n.partIdx) ?? hand;
    }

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

  const finalEvents =
    hasExplicitStaffs || useTwoPartsAsHands
      ? events
      : assignHandsErgonomically(events, { recolorMonochrome: true });

  const lastEv = finalEvents[finalEvents.length - 1];
  const lastEnd = Math.max(...lastEv.notes.map((n) => n.time + n.duration));
  const duration = Number((lastEnd + 1.5).toFixed(2));

  return {
    version: 1,
    fingerprint: fingerprint ?? `musicxml::${title}::${xmlText.length}`,
    title,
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
    musicXml: xmlText,
    createdAt: Date.now(),
  };
}

/**
 * Extracts and parses a compressed `.mxl` MusicXML archive.
 */
export async function parseMxlBuffer(
  buffer: ArrayBuffer | Uint8Array,
  fallbackTitle = 'MusicXML-Song',
  fingerprint?: string
): Promise<SongData> {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);

  let targetPath: string | null = null;
  const containerXml = await extractTextFileFromZip(
    bytes,
    (name) => name.replace(/\\/g, '/').toLowerCase() === 'meta-inf/container.xml'
  );
  if (containerXml) {
    const m = /full-path\s*=\s*["']([^"']+)["']/i.exec(containerXml);
    if (m?.[1]) targetPath = m[1].replace(/\\/g, '/');
  }

  let scoreXml: string | null = null;
  if (targetPath) {
    const wanted = targetPath.toLowerCase();
    scoreXml = await extractTextFileFromZip(
      bytes,
      (name) => name.replace(/\\/g, '/').toLowerCase() === wanted
    );
  }
  if (!scoreXml) {
    scoreXml = await extractTextFileFromZip(bytes, (name) => {
      const lower = name.replace(/\\/g, '/').toLowerCase();
      return (
        !lower.startsWith('meta-inf/') &&
        (lower.endsWith('.musicxml') || lower.endsWith('.xml'))
      );
    });
  }

  if (!scoreXml) {
    throw new Error('Keine MusicXML-Partitur in der .mxl-Datei gefunden.');
  }

  return parseMusicXml(scoreXml, fallbackTitle, fingerprint);
}
