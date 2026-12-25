import type { DetectedNote, PracticeEvent } from '../types';
import { midiToFreq } from './music';

/**
 * Pure helper that collects every note whose onset falls strictly inside `(prevTime, currTime]`
 * (or exactly `0` when starting from `prevTime === 0`). Returns `[]` on backward seeks or large jumps
 * so scrubbing never fires a wall of notes.
 */
export function collectNotesToTrigger(
  events: PracticeEvent[],
  prevTime: number,
  currTime: number
): DetectedNote[] {
  if (currTime < prevTime) return [];
  if (currTime - prevTime > 0.5) return [];

  const out: DetectedNote[] = [];
  for (const ev of events) {
    if (ev.time > currTime + 0.05) break;
    for (const note of ev.notes) {
      if ((prevTime === 0 && note.time === 0) || (note.time > prevTime && note.time <= currTime)) {
        out.push(note);
      }
    }
  }
  return out;
}

interface ActiveVoice {
  stopAt: (when: number) => void;
}

/**
 * Warm, zero-dependency polyphonic Web Audio piano synthesizer.
 * Uses layered harmonics (triangle fundamental + detuned 2nd + subtle bass 3rd),
 * dynamic hammer low-pass filter envelope, natural decay, and a master limiter.
 */
export class PianoSynth {
  private audioCtx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private voices = new Set<ActiveVoice>();

  unlock(): AudioContext | null {
    if (typeof window === 'undefined') return null;

    if (!this.audioCtx) {
      const AudioCtxCtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtxCtor) return null;

      const ctx = new AudioCtxCtor();
      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -12;
      compressor.knee.value = 18;
      compressor.ratio.value = 6;
      compressor.attack.value = 0.003;
      compressor.release.value = 0.15;

      const master = ctx.createGain();
      master.gain.value = 0.72;

      master.connect(compressor);
      compressor.connect(ctx.destination);

      this.audioCtx = ctx;
      this.masterGain = master;
    }

    if (this.audioCtx.state === 'suspended') {
      this.audioCtx.resume().catch(() => undefined);
    }

    return this.audioCtx;
  }

  playNote(midi: number, durationSec = 0.7, velocity = 0.72): void {
    const ctx = this.unlock();
    const master = this.masterGain;
    if (!ctx || !master) return;

    const now = ctx.currentTime;
    const f0 = midiToFreq(midi);
    const sustainDur = Math.min(4.5, Math.max(0.25, durationSec * 1.15));
    const releaseSec = 0.22;
    const peakGain = Math.min(0.42, Math.max(0.05, velocity * 0.34));

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 0.7;
    const brightFreq = Math.min(8200, Math.max(600, f0 * 7));
    const warmFreq = Math.min(2800, Math.max(320, f0 * 2.2));
    filter.frequency.setValueAtTime(brightFreq, now);
    filter.frequency.exponentialRampToValueAtTime(warmFreq, now + Math.min(0.65, sustainDur));

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(peakGain, now + 0.008);
    env.gain.exponentialRampToValueAtTime(Math.max(0.0008, peakGain * 0.32), now + Math.min(0.4, sustainDur * 0.5));
    env.gain.exponentialRampToValueAtTime(0.0001, now + sustainDur + releaseSec);

    filter.connect(env);
    env.connect(master);

    const oscs: Array<{ osc: OscillatorNode; gain: GainNode }> = [];

    // 1. Warm triangle fundamental
    const osc1 = ctx.createOscillator();
    const g1 = ctx.createGain();
    osc1.type = 'triangle';
    osc1.frequency.setValueAtTime(f0, now);
    g1.gain.value = 1.0;
    osc1.connect(g1);
    g1.connect(filter);
    oscs.push({ osc: osc1, gain: g1 });

    // 2. Slightly detuned sine 2nd harmonic for natural piano chorus warmth
    const osc2 = ctx.createOscillator();
    const g2 = ctx.createGain();
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(f0 * 2, now);
    osc2.detune.setValueAtTime(2, now);
    g2.gain.value = midi > 76 ? 0.14 : 0.28;
    osc2.connect(g2);
    g2.connect(filter);
    oscs.push({ osc: osc2, gain: g2 });

    // 3. Subtle 3rd harmonic on bass/low-mid notes so phone speakers reproduce them cleanly
    if (midi < 72) {
      const osc3 = ctx.createOscillator();
      const g3 = ctx.createGain();
      osc3.type = 'sine';
      osc3.frequency.setValueAtTime(f0 * 3, now);
      g3.gain.value = midi < 48 ? 0.18 : 0.09;
      osc3.connect(g3);
      g3.connect(filter);
      oscs.push({ osc: osc3, gain: g3 });
    }

    let stopped = false;
    const voice: ActiveVoice = {
      stopAt: (when: number) => {
        if (stopped) return;
        stopped = true;
        try {
          env.gain.cancelScheduledValues(when);
          env.gain.setValueAtTime(Math.max(0.0001, env.gain.value), when);
          env.gain.exponentialRampToValueAtTime(0.0001, when + 0.045);
          for (const { osc } of oscs) {
            osc.stop(when + 0.06);
          }
        } catch {
          // Ignore already-stopped oscillators.
        }
        this.voices.delete(voice);
      },
    };
    this.voices.add(voice);

    const endTime = now + sustainDur + releaseSec + 0.04;
    for (const { osc } of oscs) {
      osc.start(now);
      osc.stop(endTime);
    }

    osc1.onended = () => {
      this.voices.delete(voice);
      try {
        filter.disconnect();
        env.disconnect();
        for (const { gain } of oscs) gain.disconnect();
      } catch {
        // Ignore disconnect errors.
      }
    };
  }

  playChord(midis: number[], durationSec = 0.9): void {
    if (midis.length === 0) return;
    const vel = Math.min(0.85, 0.78 / Math.sqrt(midis.length));
    for (const midi of midis) {
      this.playNote(midi, durationSec, vel);
    }
  }

  stopAll(): void {
    if (!this.audioCtx) return;
    const now = this.audioCtx.currentTime;
    for (const voice of Array.from(this.voices)) {
      voice.stopAt(now);
    }
    this.voices.clear();
  }

  dispose(): void {
    this.stopAll();
    if (this.audioCtx) {
      this.audioCtx.close().catch(() => undefined);
      this.audioCtx = null;
      this.masterGain = null;
    }
  }
}
