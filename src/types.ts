export type KeyRangePreset = '88' | '76' | '61' | '49' | 'custom';

export interface NormalizedRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type ScanMode = 'keys' | 'above_keys';

export interface CalibrationConfig {
  rect: NormalizedRect;
  startMidi: number;
  endMidi: number;
  scanMode: ScanMode;
  whiteSampleYRatio: number;
  blackSampleYRatio: number;
  aboveOffsetRatio: number;
  colorThreshold: number;
  stepMs: number;
  startTime: number;
  endTime: number;
}

export interface DetectedNote {
  midi: number;
  time: number;
  duration: number;
  hand: 'left' | 'right';
  color: string;
}

export interface PracticeEvent {
  id: number;
  time: number;
  notes: DetectedNote[];
  /** Optional 0-based MusicXML source measure index for exact OSMD cursor sync. */
  scoreMeasureIndex?: number;
  /** Optional whole-note offset inside the measure (matches OSMD CurrentRelativeInMeasureTimestamp.RealValue). */
  scoreInMeasureWholeNotes?: number;
  /** Optional cumulative enrolled whole-note position across unrolled repeats. */
  scoreWholeNotes?: number;
}

export interface SongData {
  version: 1;
  fingerprint: string;
  title: string;
  duration: number;
  calibration: CalibrationConfig;
  events: PracticeEvent[];
  musicXml?: string;
  createdAt: number;
}

export type HandFilter = 'both' | 'right' | 'left';

export interface PracticeSettings {
  sensitivityDb: number;
  noiseGateDb: number;
  toleranceMode: 'balanced' | 'strict';
  octaveFlexible: boolean;
  muteVideoInWaitMode: boolean;
  stepBackCount: number;
  playbackRate: number;
  handFilter: HandFilter;
  waitModeEnabled: boolean;
  showSheetMusic: boolean;
}

export interface KeyGeometry {
  midi: number;
  isBlack: boolean;
  x: number;
  y: number;
  width: number;
  height: number;
  sampleX: number;
  sampleY: number;
}

export interface ScanProgress {
  phase: 'baseline' | 'scanning' | 'finalizing';
  progress: number; // 0..1
  currentTime: number;
  totalDuration: number;
  detectedNotes: number;
}

export interface LibrarySongEntry {
  file: string;
  title: string;
  format?: 'json' | 'midi' | 'musicxml' | 'mxl';
  duration: number;
  eventCount: number;
  noteCount: number;
  createdAt: number;
}

export interface MediaPlaybackHandle {
  getCurrentTime: () => number;
  getDuration: () => number;
  isPaused: () => boolean;
  play: () => Promise<void> | void;
  pause: () => void;
  seek: (timeSec: number) => void;
  setPlaybackRate: (rate: number) => void;
  setMuted: (muted: boolean) => void;
}
