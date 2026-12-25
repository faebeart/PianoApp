export type RGB = [number, number, number];

export interface HSV {
  h: number; // 0..360
  s: number; // 0..1
  v: number; // 0..1
}

export function rgbToHsv(r: number, g: number, b: number): HSV {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const delta = max - min;

  let h = 0;
  if (delta > 0) {
    if (max === rn) {
      h = ((gn - bn) / delta) % 6;
    } else if (max === gn) {
      h = (bn - rn) / delta + 2;
    } else {
      h = (rn - gn) / delta + 4;
    }
    h *= 60;
    if (h < 0) h += 360;
  }

  const s = max === 0 ? 0 : delta / max;
  return { h, s, v: max };
}

export function rgbDistance(a: RGB, b: RGB): number {
  const dr = a[0] - b[0];
  const dg = a[1] - b[1];
  const db = a[2] - b[2];
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

export function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return (
    '#' +
    clamp(r).toString(16).padStart(2, '0') +
    clamp(g).toString(16).padStart(2, '0') +
    clamp(b).toString(16).padStart(2, '0')
  );
}

export function rgbLuma(rgb: RGB): number {
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}

function circularAngleDiffDeg(aRad: number, bRad: number): number {
  let diff = Math.abs(aRad - bRad) % (Math.PI * 2);
  if (diff > Math.PI) diff = Math.PI * 2 - diff;
  return (diff * 180) / Math.PI;
}

/**
 * Runs circular 2-means clustering on hue and returns `'left' | 'right'` hints
 * ONLY when two clearly separated color clusters exist (>= 35° apart, each >= 5% of notes).
 * Returns `null` entries for monochrome tutorials (e.g. all-green Synthesia videos).
 */
export function detectColorHandHints(
  notes: Array<{ midi: number; rgb: RGB }>
): Array<'left' | 'right' | null> {
  const empty = (): Array<'left' | 'right' | null> => new Array(notes.length).fill(null);
  if (notes.length === 0) return [];

  const saturated = notes
    .map((note, idx) => {
      const hsv = rgbToHsv(note.rgb[0], note.rgb[1], note.rgb[2]);
      const rad = (hsv.h * Math.PI) / 180;
      return {
        idx,
        midi: note.midi,
        s: hsv.s,
        vx: Math.cos(rad),
        vy: Math.sin(rad),
      };
    })
    .filter((item) => item.s >= 0.25);

  const minClusterSize = Math.max(1, Math.ceil(notes.length * 0.05));
  if (saturated.length < minClusterSize * 2) {
    return empty();
  }

  // Deterministic initialization: pick the pair with maximal angular separation.
  let c0x = saturated[0].vx;
  let c0y = saturated[0].vy;
  let c1x = c0x;
  let c1y = c0y;
  let maxDistSq = -1;

  for (let i = 0; i < saturated.length; i++) {
    const dx = saturated[i].vx - c0x;
    const dy = saturated[i].vy - c0y;
    const dSq = dx * dx + dy * dy;
    if (dSq > maxDistSq) {
      maxDistSq = dSq;
      c1x = saturated[i].vx;
      c1y = saturated[i].vy;
    }
  }

  if (maxDistSq < 0.1) {
    return empty();
  }

  const assignments = new Array<0 | 1>(saturated.length).fill(0);

  for (let iter = 0; iter < 12; iter++) {
    let changed = false;
    let sum0x = 0;
    let sum0y = 0;
    let count0 = 0;
    let sum1x = 0;
    let sum1y = 0;
    let count1 = 0;

    for (let i = 0; i < saturated.length; i++) {
      const p = saturated[i];
      const d0 = (p.vx - c0x) * (p.vx - c0x) + (p.vy - c0y) * (p.vy - c0y);
      const d1 = (p.vx - c1x) * (p.vx - c1x) + (p.vy - c1y) * (p.vy - c1y);
      const cluster: 0 | 1 = d0 <= d1 ? 0 : 1;
      if (assignments[i] !== cluster) {
        assignments[i] = cluster;
        changed = true;
      }
      if (cluster === 0) {
        sum0x += p.vx;
        sum0y += p.vy;
        count0++;
      } else {
        sum1x += p.vx;
        sum1y += p.vy;
        count1++;
      }
    }

    if (count0 > 0) {
      const len = Math.hypot(sum0x, sum0y) || 1;
      c0x = sum0x / len;
      c0y = sum0y / len;
    }
    if (count1 > 0) {
      const len = Math.hypot(sum1x, sum1y) || 1;
      c1x = sum1x / len;
      c1y = sum1y / len;
    }

    if (!changed) break;
  }

  let count0 = 0;
  let count1 = 0;
  let midiSum0 = 0;
  let midiSum1 = 0;
  for (let i = 0; i < saturated.length; i++) {
    if (assignments[i] === 0) {
      count0++;
      midiSum0 += saturated[i].midi;
    } else {
      count1++;
      midiSum1 += saturated[i].midi;
    }
  }

  if (count0 < minClusterSize || count1 < minClusterSize) {
    return empty();
  }

  const angle0 = Math.atan2(c0y, c0x);
  const angle1 = Math.atan2(c1y, c1x);
  if (circularAngleDiffDeg(angle0, angle1) < 35) {
    return empty();
  }

  const meanMidi0 = midiSum0 / count0;
  const meanMidi1 = midiSum1 / count1;
  const cluster0Hand: 'left' | 'right' = meanMidi0 <= meanMidi1 ? 'left' : 'right';
  const cluster1Hand: 'left' | 'right' = cluster0Hand === 'left' ? 'right' : 'left';

  const result = empty();
  for (let i = 0; i < saturated.length; i++) {
    result[saturated[i].idx] = assignments[i] === 0 ? cluster0Hand : cluster1Hand;
  }
  return result;
}

/**
 * Classifies detected Synthesia notes into left/right hands using circular
 * 2-means clustering on hue. Falls back to pitch split at middle C (MIDI 60)
 * when colors are uniform or insufficiently separated.
 */
export function classifyHandsByColor(
  notes: Array<{ midi: number; rgb: RGB }>
): Array<'left' | 'right'> {
  const hints = detectColorHandHints(notes);
  return hints.map((h, i) => h ?? (notes[i].midi < 60 ? 'left' : 'right'));
}
