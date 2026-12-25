import { midiToFreq } from './music';

export interface EvaluateExpectedOptions {
  sensitivityDb: number;
  toleranceMode: 'balanced' | 'strict';
  octaveFlexible?: boolean;
  consecutiveHits: Map<number, number>;
  requiredFrames?: number;
}

export interface EvaluateExpectedResult {
  newlyMatched: Set<number>;
  allMatched: boolean;
  progress: number;
}

export interface AcousticSample {
  rmsLevel: number;
  scoresDb: Float32Array;
  heardMidis: number[];
}

function medianOfArray(values: number[]): number {
  if (values.length === 0) return -120;
  values.sort((a, b) => a - b);
  const mid = Math.floor(values.length / 2);
  return values.length % 2 === 0 ? (values[mid - 1] + values[mid]) / 2 : values[mid];
}

/**
 * Computes a harmonic SNR score (in dB above local spectral neighborhood / ambient floor)
 * for every MIDI note 21..108 from an FFT dB magnitude spectrum (as returned by AnalyserNode.getFloatFrequencyData).
 * Designed so missing upper harmonics never dilute strong fundamentals on acoustic pianos,
 * and bass notes remain strongly detectable even on phone microphones with <130 Hz rolloff.
 */
export function analyzeSpectrumForPiano(
  freqData: Float32Array,
  sampleRate: number,
  fftSize: number,
  ambientFloorDb: Float32Array | null = null
): Float32Array {
  const scores = new Float32Array(128);
  scores.fill(-60);

  const binHz = sampleRate / fftSize;
  const nyquist = sampleRate / 2;
  const maxBin = freqData.length - 1;
  // +/-48 cents handles typical home piano tuning drift & string inharmonicity without bleeding into neighbors.
  const centsFactorHigh = Math.pow(2, 48 / 1200);
  const centsFactorLow = Math.pow(2, -48 / 1200);
  const neighborBuf: number[] = [];

  for (let midi = 21; midi <= 108; midi++) {
    const f0 = midiToFreq(midi);
    const snrs: number[] = [-20, -20, -20, -20];
    let strongHarmonics = 0;

    for (let h = 1; h <= 4; h++) {
      const fh = f0 * h;
      if (fh >= nyquist * 0.96) continue;

      const lowBin = Math.max(1, Math.floor((fh * centsFactorLow) / binHz));
      const highBin = Math.min(maxBin, Math.ceil((fh * centsFactorHigh) / binHz));
      if (lowBin > maxBin) continue;

      let peakDb = -160;
      let peakBin = lowBin;
      for (let b = lowBin; b <= highBin; b++) {
        const val = Number.isFinite(freqData[b]) ? freqData[b] : -160;
        if (val > peakDb) {
          peakDb = val;
          peakBin = b;
        }
      }

      // Measure local noise floor around peak while excluding immediate +/-2 peak bins.
      neighborBuf.length = 0;
      const nbStart = Math.max(1, peakBin - 12);
      const nbEnd = Math.min(maxBin, peakBin + 12);
      for (let b = nbStart; b <= nbEnd; b++) {
        if (Math.abs(b - peakBin) <= 2) continue;
        const val = Number.isFinite(freqData[b]) ? freqData[b] : -160;
        neighborBuf.push(val);
      }

      const localFloor = medianOfArray(neighborBuf);
      let refFloor = localFloor;
      if (ambientFloorDb && peakBin < ambientFloorDb.length) {
        const amb = ambientFloorDb[peakBin];
        if (Number.isFinite(amb)) {
          refFloor = Math.max(localFloor, amb);
        }
      }

      const snr = Math.max(-20, peakDb - refFloor);
      snrs[h - 1] = snr;
      if (snr >= 6) {
        strongHarmonics++;
      }
    }

    const [snr1, snr2, snr3, snr4] = snrs;
    let score = -60;

    if (midi < 45) {
      // Bass: phone mics often attenuate <130 Hz fundamental. Confirm using the odd 3rd harmonic (snr3)
      // so playing an octave higher (e.g. G3) does not falsely match G2 unless octaveFlexible is enabled.
      if (snr3 >= 6 && snr2 >= 4) {
        score = (snr2 + snr3) / 2 + Math.max(0, snr1) * 0.15 + Math.max(0, snr4) * 0.08;
      } else {
        score = Math.max(0, snr1) * 0.75 + Math.max(0, snr3) * 0.25;
      }
    } else if (midi <= 80) {
      // Mid: avoid diluting a strong fundamental if 3rd/4th harmonics are weak.
      score = Math.max(0.84 * snr1, 0.72 * snr1 + 0.28 * Math.max(snr2, snr3));
    } else {
      // Treble: fundamental dominates cleanly.
      score = Math.max(snr1, 0.8 * snr1 + 0.2 * Math.max(0, snr2));
    }

    if (strongHarmonics >= 2) {
      score += 1.5;
    }

    scores[midi] = score;
  }

  return scores;
}

/**
 * Decays the wait-mode baseline downward toward current levels (and toward 0 dB at 10 dB/s)
 * so lingering previous notes don't immediately auto-skip while repeated notes never deadlock.
 */
export function decayWaitBaseline(
  baseline: Float32Array,
  scoresDb: Float32Array,
  dtSec: number
): void {
  const safeDt = Math.max(0, Math.min(0.25, dtSec));
  const decayStep = 10 * safeDt;
  for (let m = 21; m <= 108; m++) {
    const current = Number.isFinite(scoresDb[m]) ? scoresDb[m] : -20;
    let b = Number.isFinite(baseline[m]) ? baseline[m] : 0;
    if (current < b) {
      b = current;
    }
    if (b > 0) {
      b = Math.max(0, b - decayStep);
    }
    baseline[m] = Math.max(-20, b);
  }
}

/**
 * Evaluates whether the expected MIDI note(s) for the current Wait-Mode step
 * have been freshly struck on an acoustic piano. Latches already-matched notes
 * to support naturally rolled/arpeggiated chords.
 */
export function evaluateExpectedNotes(
  scoresDb: Float32Array,
  pauseBaselineDb: Float32Array | null,
  expectedMidis: number[],
  previouslyMatched: Set<number>,
  options: EvaluateExpectedOptions
): EvaluateExpectedResult {
  const {
    sensitivityDb,
    toleranceMode,
    octaveFlexible = false,
    consecutiveHits,
    requiredFrames = 2,
  } = options;

  const uniqueExpected = Array.from(new Set(expectedMidis));
  const newlyMatched = new Set<number>(previouslyMatched);

  if (uniqueExpected.length === 0) {
    return { newlyMatched, allMatched: true, progress: 1 };
  }

  const chordBonus =
    toleranceMode === 'balanced' && uniqueExpected.length >= 3 ? -2 : 0;
  const effectiveThreshold = Math.max(4, sensitivityDb + chordBonus);

  for (const midi of uniqueExpected) {
    if (newlyMatched.has(midi)) continue;

    // Candidate MIDI values to test (supports optional octave-flexible mode for small phone mics).
    const candidates = octaveFlexible
      ? [midi, midi - 12, midi + 12].filter((c) => c >= 21 && c <= 108)
      : [midi];

    let bestScore = -60;
    let bestBaseline = -60;
    for (const c of candidates) {
      const s = scoresDb[c] ?? -60;
      if (s > bestScore) {
        bestScore = s;
        bestBaseline = pauseBaselineDb ? (pauseBaselineDb[c] ?? -60) : -60;
      }
    }

    const onsetDelta = bestScore - bestBaseline;
    const hasFreshOnset = onsetDelta >= 2.5 || bestBaseline < effectiveThreshold * 0.85;

    // In strict mode, suppress possible octave-harmonic bleed when a note 12 semitones below is far louder.
    let suppressedByLowerOctave = false;
    if (toleranceMode === 'strict' && !octaveFlexible && midi >= 33) {
      const lowerScore = scoresDb[midi - 12] ?? -60;
      const lowerExpected = uniqueExpected.includes(midi - 12);
      if (!lowerExpected && lowerScore > bestScore + 8) {
        suppressedByLowerOctave = true;
      }
    }

    const hitNow = bestScore >= effectiveThreshold && hasFreshOnset && !suppressedByLowerOctave;
    if (hitNow) {
      const count = (consecutiveHits.get(midi) ?? 0) + 1;
      consecutiveHits.set(midi, count);
      if (count >= requiredFrames) {
        newlyMatched.add(midi);
      }
    } else {
      consecutiveHits.set(midi, 0);
    }
  }

  let matchedCount = 0;
  for (const midi of uniqueExpected) {
    if (newlyMatched.has(midi)) matchedCount++;
  }

  return {
    newlyMatched,
    allMatched: matchedCount === uniqueExpected.length,
    progress: matchedCount / uniqueExpected.length,
  };
}

export class AcousticPianoDetector {
  private audioCtx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private silentGain: GainNode | null = null;
  private stream: MediaStream | null = null;
  private freqBuffer: Float32Array<ArrayBuffer> | null = null;
  private timeBuffer: Float32Array<ArrayBuffer> | null = null;
  private ambientFloorDb: Float32Array | null = null;
  private pauseBaselineDb: Float32Array | null = null;
  private consecutiveHits = new Map<number, number>();
  private running = false;

  get isRunning(): boolean {
    return this.running;
  }

  get hasNoiseCalibration(): boolean {
    return this.ambientFloorDb !== null;
  }

  getPauseBaseline(): Float32Array | null {
    return this.pauseBaselineDb;
  }

  getConsecutiveHits(): Map<number, number> {
    return this.consecutiveHits;
  }

  async start(): Promise<void> {
    if (this.running) {
      if (this.audioCtx?.state === 'suspended') {
        await this.audioCtx.resume();
      }
      return;
    }

    if (typeof window === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      throw new Error(
        'Mikrofonzugriff ist hier nicht verfügbar. Auf Android/Handys benötigt der Browser eine sichere HTTPS-Verbindung (oder localhost).'
      );
    }

    const AudioCtxCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;

    if (!AudioCtxCtor) {
      throw new Error('Web Audio API wird von diesem Browser nicht unterstützt.');
    }

    // Create & resume AudioContext synchronously inside the click/tap gesture BEFORE awaiting getUserMedia
    // so Android Chrome never leaves the AudioContext permanently suspended.
    const audioCtx = new AudioCtxCtor();
    const resumePromise = audioCtx.state === 'suspended' ? audioCtx.resume().catch(() => undefined) : Promise.resolve();

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
        video: false,
      });
    } catch (err) {
      audioCtx.close().catch(() => undefined);
      const name = err instanceof DOMException ? err.name : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        throw new Error(
          'Mikrofon-Berechtigung wurde verweigert. Bitte erlaube den Zugriff in den Browser-Einstellungen.'
        );
      }
      if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        throw new Error('Kein Mikrofon gefunden.');
      }
      throw new Error('Mikrofon konnte nicht gestartet werden.');
    }

    await resumePromise;
    if (audioCtx.state === 'suspended') {
      await audioCtx.resume().catch(() => undefined);
    }

    const source = audioCtx.createMediaStreamSource(stream);
    const analyser = audioCtx.createAnalyser();
    analyser.fftSize = 8192;
    analyser.smoothingTimeConstant = 0.2;
    analyser.minDecibels = -110;
    analyser.maxDecibels = -10;

    // Route through a silent GainNode to destination so Android/Chromium keeps pulling frames continuously.
    const silentGain = audioCtx.createGain();
    silentGain.gain.value = 0;

    source.connect(analyser);
    analyser.connect(silentGain);
    silentGain.connect(audioCtx.destination);

    this.stream = stream;
    this.audioCtx = audioCtx;
    this.analyser = analyser;
    this.silentGain = silentGain;
    this.freqBuffer = new Float32Array(new ArrayBuffer(analyser.frequencyBinCount * 4));
    this.timeBuffer = new Float32Array(new ArrayBuffer(analyser.fftSize * 4));
    this.running = true;
  }

  async calibrateNoiseFloor(durationMs = 800): Promise<void> {
    if (!this.running || !this.analyser || !this.freqBuffer) {
      throw new Error('Bitte zuerst das Mikrofon starten.');
    }

    const acc = new Float64Array(this.freqBuffer.length);
    let frames = 0;
    const endAt = performance.now() + durationMs;

    while (performance.now() < endAt && this.running && this.analyser && this.freqBuffer) {
      this.analyser.getFloatFrequencyData(this.freqBuffer);
      for (let i = 0; i < this.freqBuffer.length; i++) {
        const val = Number.isFinite(this.freqBuffer[i]) ? this.freqBuffer[i] : -120;
        acc[i] += val;
      }
      frames++;
      await new Promise((r) => window.setTimeout(r, 40));
    }

    if (frames > 0) {
      const floor = new Float32Array(acc.length);
      for (let i = 0; i < acc.length; i++) {
        // Add tiny +1.5 dB safety margin above ambient average.
        floor[i] = acc[i] / frames + 1.5;
      }
      this.ambientFloorDb = floor;
    }
  }

  clearNoiseCalibration(): void {
    this.ambientFloorDb = null;
  }

  markWaitStart(): void {
    if (this.running) {
      const current = this.sample(9);
      this.pauseBaselineDb = current.scoresDb.slice();
    } else {
      this.pauseBaselineDb = null;
    }
    this.consecutiveHits.clear();
  }

  updateWaitBaseline(scoresDb: Float32Array, dtSec: number): void {
    if (!this.pauseBaselineDb) return;
    decayWaitBaseline(this.pauseBaselineDb, scoresDb, dtSec);
  }

  sample(displayThresholdDb = 9): AcousticSample {
    const emptyScores = new Float32Array(128);
    emptyScores.fill(-60);

    if (!this.running || !this.analyser || !this.audioCtx || !this.freqBuffer || !this.timeBuffer) {
      return { rmsLevel: 0, scoresDb: emptyScores, heardMidis: [] };
    }

    if (this.audioCtx.state === 'suspended') {
      this.audioCtx.resume().catch(() => undefined);
    }

    this.analyser.getFloatFrequencyData(this.freqBuffer);
    this.analyser.getFloatTimeDomainData(this.timeBuffer);

    let sumSq = 0;
    for (let i = 0; i < this.timeBuffer.length; i++) {
      const v = this.timeBuffer[i];
      sumSq += v * v;
    }
    const rms = Math.sqrt(sumSq / this.timeBuffer.length);
    const rmsLevel = Math.min(1, rms * 14);

    const scoresDb = analyzeSpectrumForPiano(
      this.freqBuffer,
      this.audioCtx.sampleRate,
      this.analyser.fftSize,
      this.ambientFloorDb
    );

    const candidates: Array<{ midi: number; score: number }> = [];
    for (let midi = 21; midi <= 108; midi++) {
      if (scoresDb[midi] >= displayThresholdDb) {
        candidates.push({ midi, score: scoresDb[midi] });
      }
    }
    candidates.sort((a, b) => b.score - a.score);

    return {
      rmsLevel,
      scoresDb,
      heardMidis: candidates.slice(0, 6).map((c) => c.midi),
    };
  }

  stop(): void {
    this.running = false;
    this.pauseBaselineDb = null;
    this.consecutiveHits.clear();

    if (this.silentGain) {
      try {
        this.silentGain.disconnect();
      } catch {
        // Ignore disconnect errors.
      }
      this.silentGain = null;
    }
    if (this.stream) {
      this.stream.getTracks().forEach((track) => track.stop());
      this.stream = null;
    }
    if (this.audioCtx) {
      this.audioCtx.close().catch(() => undefined);
      this.audioCtx = null;
    }
    this.analyser = null;
    this.freqBuffer = null;
    this.timeBuffer = null;
  }
}
