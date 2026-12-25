import { midiToFreq } from './music';

export interface EvaluateExpectedOptions {
  sensitivityDb: number;
  toleranceMode: 'balanced' | 'strict';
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

const HARMONIC_WEIGHTS_BASS = [0.35, 1.0, 0.85, 0.6];
const HARMONIC_WEIGHTS_MID = [1.0, 0.7, 0.4, 0.2];
const HARMONIC_WEIGHTS_TREBLE = [1.0, 0.45, 0.15, 0.0];

function getHarmonicWeights(midi: number): number[] {
  if (midi < 45) return HARMONIC_WEIGHTS_BASS;
  if (midi <= 80) return HARMONIC_WEIGHTS_MID;
  return HARMONIC_WEIGHTS_TREBLE;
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
  const centsFactorHigh = Math.pow(2, 35 / 1200);
  const centsFactorLow = Math.pow(2, -35 / 1200);
  const neighborBuf: number[] = [];

  for (let midi = 21; midi <= 108; midi++) {
    const f0 = midiToFreq(midi);
    const weights = getHarmonicWeights(midi);

    let weightedSnrSum = 0;
    let weightTotal = 0;
    let strongHarmonics = 0;

    for (let h = 1; h <= 4; h++) {
      const weight = weights[h - 1];
      if (weight <= 0) continue;

      const fh = f0 * h;
      if (fh >= nyquist * 0.96) break;

      const lowBin = Math.max(1, Math.floor((fh * centsFactorLow) / binHz));
      const highBin = Math.min(maxBin, Math.ceil((fh * centsFactorHigh) / binHz));
      if (lowBin > maxBin) break;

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
      if (snr >= 6) {
        strongHarmonics++;
      }

      weightedSnrSum += snr * weight;
      weightTotal += weight;
    }

    if (weightTotal > 0) {
      let score = weightedSnrSum / weightTotal;
      // Mild bonus when multiple piano harmonics agree simultaneously (reduces single-tone interference).
      if (strongHarmonics >= 2) {
        score += 1.5;
      }
      scores[midi] = score;
    }
  }

  return scores;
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
  const { sensitivityDb, toleranceMode, consecutiveHits, requiredFrames = 2 } = options;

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

    const score = scoresDb[midi] ?? -60;
    const baseline = pauseBaselineDb ? (pauseBaselineDb[midi] ?? -60) : -60;
    const onsetDelta = score - baseline;
    const hasFreshOnset = onsetDelta >= 3.5 || baseline < effectiveThreshold * 0.75;

    // In strict mode, suppress possible octave-harmonic bleed when a note 12 semitones below is far louder.
    let suppressedByLowerOctave = false;
    if (toleranceMode === 'strict' && midi >= 33) {
      const lowerScore = scoresDb[midi - 12] ?? -60;
      const lowerExpected = uniqueExpected.includes(midi - 12);
      if (!lowerExpected && lowerScore > score + 8) {
        suppressedByLowerOctave = true;
      }
    }

    const hitNow = score >= effectiveThreshold && hasFreshOnset && !suppressedByLowerOctave;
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

    const AudioCtxCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;

    if (!AudioCtxCtor) {
      stream.getTracks().forEach((t) => t.stop());
      throw new Error('Web Audio API wird von diesem Browser nicht unterstützt.');
    }

    const audioCtx = new AudioCtxCtor();
    if (audioCtx.state === 'suspended') {
      await audioCtx.resume();
    }

    const source = audioCtx.createMediaStreamSource(stream);
    const analyser = audioCtx.createAnalyser();
    analyser.fftSize = 8192;
    analyser.smoothingTimeConstant = 0.25;
    analyser.minDecibels = -110;
    analyser.maxDecibels = -10;
    source.connect(analyser);

    this.stream = stream;
    this.audioCtx = audioCtx;
    this.analyser = analyser;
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
      const current = this.sample(12);
      this.pauseBaselineDb = current.scoresDb.slice();
    } else {
      this.pauseBaselineDb = null;
    }
    this.consecutiveHits.clear();
  }

  sample(displayThresholdDb = 12): AcousticSample {
    const emptyScores = new Float32Array(128);
    emptyScores.fill(-60);

    if (!this.running || !this.analyser || !this.audioCtx || !this.freqBuffer || !this.timeBuffer) {
      return { rmsLevel: 0, scoresDb: emptyScores, heardMidis: [] };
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
