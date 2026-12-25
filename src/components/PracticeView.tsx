import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Download,
  Hand,
  Headphones,
  Mic,
  MicOff,
  Music,
  Pause,
  Pencil,
  Piano,
  Play,
  Repeat,
  RotateCcw,
  ScanSearch,
  Settings2,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type {
  HandFilter,
  MediaPlaybackHandle,
  PracticeSettings,
  SongData,
} from '../types';
import {
  AcousticPianoDetector,
  evaluateExpectedNotes,
} from '../core/audioDetector';
import { OptionalMidiInput, type MidiStatus } from '../core/midiInput';
import { formatTime, midiToNoteName } from '../core/music';
import { collectNotesToTrigger, PianoSynth } from '../core/pianoSynth';
import {
  computeStepBackTarget,
  filterEventsByHand,
  findEventIndexForTime,
  shouldPauseForEvent,
} from '../core/practiceEngine';
import { exportSongJson } from '../core/storage';
import { DemoCanvasPlayer } from './DemoCanvasPlayer';
import { HandEditorModal } from './HandEditorModal';
import { MicControlsModal } from './MicControlsModal';
import { MiniKeyboard } from './MiniKeyboard';
import { OsmdSheetStrip } from './OsmdSheetStrip';
import { SheetMusicStrip } from './SheetMusicStrip';

interface PracticeViewProps {
  song: SongData;
  videoUrl: string | null; // null for built-in demo song
  settings: PracticeSettings;
  onUpdateSettings: (patch: Partial<PracticeSettings>) => void;
  onUpdateSong: (updatedSong: SongData) => void;
  onBack: () => void;
  onRecalibrate?: () => void;
}

const SPEED_OPTIONS = [0.5, 0.75, 0.85, 1.0];
const HAND_CYCLE: Array<{ value: HandFilter; label: string }> = [
  { value: 'both', label: 'Beide' },
  { value: 'right', label: 'Rechts' },
  { value: 'left', label: 'Links' },
];

export const PracticeView: React.FC<PracticeViewProps> = ({
  song,
  videoUrl,
  settings,
  onUpdateSettings,
  onUpdateSong,
  onBack,
  onRecalibrate,
}) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const demoHandleRef = useRef<MediaPlaybackHandle>(null);
  const detectorRef = useRef<AcousticPianoDetector | null>(null);
  const midiRef = useRef<OptionalMidiInput | null>(null);
  const synthRef = useRef<PianoSynth | null>(null);

  const { filteredEvents, fullEventIndices } = useMemo(() => {
    const filtered = filterEventsByHand(song.events, settings.handFilter);
    if (settings.handFilter === 'both') {
      return {
        filteredEvents: filtered,
        fullEventIndices: filtered.map((_, idx) => idx),
      };
    }

    const indices: number[] = [];
    for (let i = 0; i < song.events.length; i++) {
      if (song.events[i].notes.some((n) => n.hand === settings.handFilter)) {
        indices.push(i);
      }
    }
    return { filteredEvents: filtered, fullEventIndices: indices };
  }, [song.events, settings.handFilter]);

  // Refs mirrored for smooth 60fps rAF loop without re-subscribing
  const eventsRef = useRef(filteredEvents);
  eventsRef.current = filteredEvents;
  const fullEventIndicesRef = useRef(fullEventIndices);
  fullEventIndicesRef.current = fullEventIndices;
  const scrubbingTimelineRef = useRef<number | null>(null);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const eventIndexRef = useRef(0);
  const waitingRef = useRef(false);
  const matchedSetRef = useRef<Set<number>>(new Set());
  const cooldownUntilMsRef = useRef(0);
  const listenModeRef = useRef(false);
  const lastSynthTimeRef = useRef(0);
  const loopRef = useRef<{ aIndex: number | null; bIndex: number | null; active: boolean }>({
    aIndex: null,
    bIndex: null,
    active: false,
  });

  // UI state
  const [currentIndex, setCurrentIndex] = useState(0);
  const fullEventIndex = fullEventIndices[currentIndex] ?? 0;
  const [currentTime, setCurrentTime] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isWaiting, setIsWaiting] = useState(false);
  const [matchedMidis, setMatchedMidis] = useState<Set<number>>(new Set());
  const [heardMidis, setHeardMidis] = useState<Set<number>>(new Set());
  const [targetScores, setTargetScores] = useState<Record<number, number>>({});
  const [micActive, setMicActive] = useState(false);
  const [micCalibrating, setMicCalibrating] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);
  const [micLevel, setMicLevel] = useState(0);
  const [hasNoiseCalib, setHasNoiseCalib] = useState(false);
  const [showMicModal, setShowMicModal] = useState(false);
  const [showHandEditor, setShowHandEditor] = useState(false);
  const [showMiniKeyboard, setShowMiniKeyboard] = useState(false);
  const [listenMode, setListenMode] = useState(false);
  const [preferOsmd, setPreferOsmd] = useState(Boolean(song.musicXml));
  const [keyboardZoom, setKeyboardZoom] = useState(true);
  const [loopUi, setLoopUi] = useState<{ aIndex: number | null; bIndex: number | null; active: boolean }>({
    aIndex: null,
    bIndex: null,
    active: false,
  });
  const [midiStatus, setMidiStatus] = useState<MidiStatus>({
    supported: false,
    connectedDevices: [],
  });
  const [videoMutedManual, setVideoMutedManual] = useState(false);

  const effectiveMuted = listenMode
    ? false
    : settings.waitModeEnabled && settings.muteVideoInWaitMode
      ? true
      : videoMutedManual;

  const getHandle = useCallback((): MediaPlaybackHandle | null => {
    if (!videoUrl) {
      return demoHandleRef.current;
    }
    const v = videoRef.current;
    if (!v) return null;
    return {
      getCurrentTime: () => v.currentTime,
      getDuration: () => (Number.isFinite(v.duration) ? v.duration : song.duration),
      isPaused: () => v.paused,
      play: () => v.play(),
      pause: () => v.pause(),
      seek: (timeSec: number) => {
        v.currentTime = Math.max(0, Math.min(song.duration, timeSec));
      },
      setPlaybackRate: (rate: number) => {
        v.playbackRate = rate;
      },
      setMuted: (muted: boolean) => {
        v.muted = muted;
      },
    };
  }, [videoUrl, song.duration]);

  // Reset OSMD preference when switching songs
  useEffect(() => {
    setPreferOsmd(Boolean(song.musicXml));
  }, [song.fingerprint, song.musicXml]);

  const handleOsmdFallback = useCallback(() => {
    setPreferOsmd(false);
  }, []);

  // Apply playbackRate and mute whenever they change
  useEffect(() => {
    const h = getHandle();
    if (h) {
      h.setPlaybackRate(settings.playbackRate);
      h.setMuted(effectiveMuted);
    }
  }, [settings.playbackRate, effectiveMuted, getHandle]);

  // Keep Android screen awake while practicing
  useEffect(() => {
    let wakeLock: WakeLockSentinel | null = null;
    const requestWakeLock = async () => {
      try {
        if ('wakeLock' in navigator) {
          wakeLock = await navigator.wakeLock.request('screen');
        }
      } catch {
        // Silently ignore if denied or unsupported.
      }
    };
    requestWakeLock();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        requestWakeLock();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      wakeLock?.release().catch(() => undefined);
    };
  }, []);

  // Re-sync eventIndex when hand filter changes
  useEffect(() => {
    const h = getHandle();
    const t = h ? h.getCurrentTime() : 0;
    const idx = findEventIndexForTime(filteredEvents, t);
    eventIndexRef.current = Math.min(idx, Math.max(0, filteredEvents.length - 1));
    waitingRef.current = false;
    matchedSetRef.current = new Set();
    setCurrentIndex(eventIndexRef.current);
    setIsWaiting(false);
    setMatchedMidis(new Set());
  }, [filteredEvents, getHandle]);

  const advancePastCurrentEvent = useCallback(() => {
    const events = eventsRef.current;
    const lp = loopRef.current;
    waitingRef.current = false;
    matchedSetRef.current = new Set();
    cooldownUntilMsRef.current = performance.now() + 160;
    detectorRef.current?.getConsecutiveHits().clear();
    setIsWaiting(false);
    setMatchedMidis(new Set());
    setTargetScores({});

    // Loop back if we just finished B marker
    if (lp.active && lp.aIndex !== null && lp.bIndex !== null && eventIndexRef.current >= lp.bIndex) {
      const targetIdx = lp.aIndex;
      const seekTime = Math.max(0, (events[targetIdx]?.time ?? 0) - 0.55);
      eventIndexRef.current = targetIdx;
      setCurrentIndex(targetIdx);
      const h = getHandle();
      h?.seek(seekTime);
      h?.play();
      setIsPlaying(true);
      return;
    }

    const nextIdx = eventIndexRef.current + 1;
    eventIndexRef.current = nextIdx;
    setCurrentIndex(Math.min(nextIdx, Math.max(0, events.length - 1)));

    const h = getHandle();
    if (h) {
      Promise.resolve(h.play()).catch(() => undefined);
      setIsPlaying(true);
    }
  }, [getHandle]);

  // Direct manual/MIDI note hit handler
  const handleManualNoteHit = useCallback(
    (midi: number) => {
      // Gently audition tapped key when mic is off and no video audio is playing
      if (!videoUrl && !detectorRef.current?.isRunning) {
        synthRef.current?.playNote(midi, 0.7, 0.75);
      }

      const ev = eventsRef.current[eventIndexRef.current];
      if (!ev || !waitingRef.current) return;
      const expected = ev.notes.map((n) => n.midi);
      if (!expected.includes(midi)) return;

      const next = new Set(matchedSetRef.current);
      next.add(midi);
      matchedSetRef.current = next;
      setMatchedMidis(new Set(next));

      if (expected.every((m) => next.has(m))) {
        advancePastCurrentEvent();
      }
    },
    [advancePastCurrentEvent, videoUrl]
  );

  // Initialize acoustic detector, piano synth, and optional Web MIDI
  useEffect(() => {
    detectorRef.current = new AcousticPianoDetector();
    synthRef.current = new PianoSynth();
    const midi = new OptionalMidiInput(
      (note) => handleManualNoteHit(note),
      (status) => setMidiStatus(status)
    );
    midiRef.current = midi;
    midi.init().catch(() => undefined);

    return () => {
      detectorRef.current?.stop();
      detectorRef.current = null;
      synthRef.current?.dispose();
      synthRef.current = null;
      midiRef.current?.dispose();
      midiRef.current = null;
    };
  }, [handleManualNoteHit]);

  const handleToggleListenMode = useCallback(() => {
    const h = getHandle();
    const next = !listenModeRef.current;

    if (next) {
      // Unlock Web Audio synchronously inside user tap gesture for Android Chrome
      synthRef.current?.unlock();
      // Pause mic detection while listening so speakers don't trigger Wait-Mode
      if (detectorRef.current?.isRunning) {
        detectorRef.current.stop();
        setMicActive(false);
        setMicCalibrating(false);
        setMicLevel(0);
        setHeardMidis(new Set());
        setTargetScores({});
        setHasNoiseCalib(false);
      }
      listenModeRef.current = true;
      setListenMode(true);
      waitingRef.current = false;
      matchedSetRef.current = new Set();
      setIsWaiting(false);
      setMatchedMidis(new Set());
      if (h) {
        const t = h.getCurrentTime();
        lastSynthTimeRef.current = Math.max(0, t - 0.02);
        Promise.resolve(h.play()).catch(() => undefined);
        setIsPlaying(true);
      }
    } else {
      listenModeRef.current = false;
      setListenMode(false);
      synthRef.current?.stopAll();
      if (h) {
        const t = h.getCurrentTime();
        const idx = findEventIndexForTime(eventsRef.current, t);
        eventIndexRef.current = Math.min(idx, Math.max(0, eventsRef.current.length - 1));
        setCurrentIndex(eventIndexRef.current);
      }
    }
  }, [getHandle]);

  const toggleMicrophone = useCallback(async () => {
    const det = detectorRef.current;
    if (!det) return;
    setMicError(null);

    if (det.isRunning) {
      det.stop();
      setMicActive(false);
      setMicCalibrating(false);
      setMicLevel(0);
      setHeardMidis(new Set());
      setTargetScores({});
      setHasNoiseCalib(false);
      return;
    }

    try {
      setMicCalibrating(true);
      await det.start(true);
      setMicActive(true);
      setHasNoiseCalib(det.hasNoiseCalibration);
      if (waitingRef.current) {
        det.markWaitStart(settingsRef.current.noiseGateDb);
      }
    } catch (err) {
      setMicError(err instanceof Error ? err.message : 'Mikrofon konnte nicht gestartet werden.');
      setMicActive(false);
    } finally {
      setMicCalibrating(false);
    }
  }, []);

  const handleCalibrateNoise = useCallback(async () => {
    const det = detectorRef.current;
    if (!det || !det.isRunning) return;
    await det.calibrateNoiseFloor(900);
    setHasNoiseCalib(det.hasNoiseCalibration);
  }, []);

  // Main 60fps Wait-Mode & audio matching loop
  useEffect(() => {
    let rafId = 0;
    let lastUiSync = 0;

    const tick = (nowMs: number) => {
      const h = getHandle();
      const events = eventsRef.current;
      const st = settingsRef.current;
      const det = detectorRef.current;

      let time = 0;
      let paused = true;

      if (h) {
        time = h.getCurrentTime();
        paused = h.isPaused();
        const waitActive = st.waitModeEnabled && !listenModeRef.current;

        // Check if we should pause at the current expected event
        if (!paused && waitActive && !waitingRef.current) {
          const targetEv = events[eventIndexRef.current];
          if (targetEv && shouldPauseForEvent(time, targetEv, 0.025)) {
            h.pause();
            h.seek(targetEv.time);
            waitingRef.current = true;
            matchedSetRef.current = new Set();
            setMatchedMidis(new Set());
            setTargetScores({});
            det?.markWaitStart(st.noiseGateDb);
            setIsWaiting(true);
            setIsPlaying(false);
          } else if (
            loopRef.current.active &&
            loopRef.current.aIndex !== null &&
            loopRef.current.bIndex !== null
          ) {
            const bEv = events[loopRef.current.bIndex];
            if (bEv && time > bEv.time + 0.65) {
              const targetIdx = loopRef.current.aIndex;
              eventIndexRef.current = targetIdx;
              setCurrentIndex(targetIdx);
              h.seek(Math.max(0, (events[targetIdx]?.time ?? 0) - 0.55));
            }
          }
        } else if (!paused && !waitActive) {
          // Handle A-B / Loop 10 cleanly in Listen Mode & continuous playback
          if (
            loopRef.current.active &&
            loopRef.current.aIndex !== null &&
            loopRef.current.bIndex !== null
          ) {
            const bEv = events[loopRef.current.bIndex];
            if (bEv && time > bEv.time + 0.65) {
              const targetIdx = loopRef.current.aIndex;
              const seekT = Math.max(0, (events[targetIdx]?.time ?? 0) - 0.55);
              eventIndexRef.current = targetIdx;
              setCurrentIndex(targetIdx);
              synthRef.current?.stopAll();
              h.seek(seekT);
              lastSynthTimeRef.current = seekT;
              time = seekT;
            }
          }

          const nextIdx = findEventIndexForTime(events, time);
          if (nextIdx !== eventIndexRef.current) {
            eventIndexRef.current = Math.min(nextIdx, Math.max(0, events.length - 1));
            setCurrentIndex(eventIndexRef.current);
          }

          // Synthesize warm piano notes in Listen Mode when playing without a local video
          if (listenModeRef.current && !videoUrl) {
            const toPlay = collectNotesToTrigger(events, lastSynthTimeRef.current, time);
            for (const n of toPlay) {
              synthRef.current?.playNote(n.midi, n.duration / st.playbackRate, 0.72);
            }
            lastSynthTimeRef.current = time;
          }
        } else if (paused && listenModeRef.current) {
          lastSynthTimeRef.current = time;
        }
      }

      // Acoustic microphone sampling (~30-60fps)
      if (det && det.isRunning) {
        const sample = det.sample(Math.max(8, st.sensitivityDb - 2), st.noiseGateDb);
        const targetEv = events[eventIndexRef.current];

        if (nowMs - lastUiSync > 75) {
          setMicLevel(sample.rmsLevel);
          setHeardMidis(new Set(sample.heardMidis));
          if (waitingRef.current && targetEv) {
            const scoresMap: Record<number, number> = {};
            for (const n of targetEv.notes) {
              scoresMap[n.midi] = Math.round(Math.max(0, sample.scoresDb[n.midi] ?? 0));
            }
            setTargetScores(scoresMap);
          }
        }

        if (waitingRef.current && targetEv && nowMs >= cooldownUntilMsRef.current) {
          // Pure downward-only baseline tracking: prevents lingering notes from self-triggering
          // while ensuring re-struck notes always unlock cleanly.
          det.updateWaitBaseline(sample.scoresDb);
          const expected = targetEv.notes.map((n) => n.midi);
          const result = evaluateExpectedNotes(
            sample.scoresDb,
            det.getPauseBaseline(),
            expected,
            matchedSetRef.current,
            {
              sensitivityDb: st.sensitivityDb,
              toleranceMode: st.toleranceMode,
              octaveFlexible: st.octaveFlexible,
              consecutiveHits: det.getConsecutiveHits(),
              requiredFrames: 3,
              rmsLevel: sample.rmsLevel,
              minRms: det.getMinRmsThreshold(),
            }
          );

          if (result.newlyMatched.size !== matchedSetRef.current.size) {
            matchedSetRef.current = result.newlyMatched;
            setMatchedMidis(new Set(result.newlyMatched));
          }

          if (result.allMatched) {
            advancePastCurrentEvent();
          }
        }
      }

      if (nowMs - lastUiSync > 80) {
        setCurrentTime(time);
        setIsPlaying(!paused);
        lastUiSync = nowMs;
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [getHandle, advancePastCurrentEvent]);

  const handleTogglePlay = useCallback(() => {
    const h = getHandle();
    if (!h) return;

    if (waitingRef.current) {
      // Pressing Play while waiting advances past the current note cleanly.
      advancePastCurrentEvent();
      return;
    }

    if (h.isPaused()) {
      if (listenModeRef.current) {
        synthRef.current?.unlock();
        lastSynthTimeRef.current = Math.max(0, h.getCurrentTime() - 0.02);
      }
      Promise.resolve(h.play()).catch(() => undefined);
      setIsPlaying(true);
    } else {
      synthRef.current?.stopAll();
      h.pause();
      setIsPlaying(false);
    }
  }, [getHandle, advancePastCurrentEvent]);

  const handleStepBack = useCallback(
    (steps: number) => {
      const h = getHandle();
      const events = eventsRef.current;
      if (!h || events.length === 0) return;

      const { nextIndex, seekTime } = computeStepBackTarget(
        events,
        eventIndexRef.current,
        steps,
        0.6
      );

      waitingRef.current = false;
      matchedSetRef.current = new Set();
      eventIndexRef.current = nextIndex;
      setCurrentIndex(nextIndex);
      setIsWaiting(false);
      setMatchedMidis(new Set());
      synthRef.current?.stopAll();
      h.seek(seekTime);
      lastSynthTimeRef.current = seekTime;
      setCurrentTime(seekTime);
      Promise.resolve(h.play()).catch(() => undefined);
      setIsPlaying(true);
    },
    [getHandle]
  );

  const seekToTime = useCallback(
    (targetTime: number) => {
      const h = getHandle();
      if (!h || song.duration <= 0) return;
      const clamped = Math.max(0, Math.min(song.duration, targetTime));

      synthRef.current?.stopAll();
      h.seek(clamped);
      lastSynthTimeRef.current = clamped;
      setCurrentTime(clamped);
      const events = eventsRef.current;
      const idx = findEventIndexForTime(events, clamped);
      eventIndexRef.current = Math.min(idx, Math.max(0, events.length - 1));
      waitingRef.current = false;
      matchedSetRef.current = new Set();
      setCurrentIndex(eventIndexRef.current);
      setIsWaiting(false);
      setMatchedMidis(new Set());
    },
    [getHandle, song.duration]
  );

  const handleScrubDelta = useCallback(
    (deltaSec: number) => {
      const h = getHandle();
      if (!h) return;
      seekToTime(h.getCurrentTime() + deltaSec);
    },
    [getHandle, seekToTime]
  );

  const handleStepForward = useCallback(
    (steps: number) => {
      if (steps === 1 && waitingRef.current) {
        advancePastCurrentEvent();
        return;
      }
      const h = getHandle();
      const events = eventsRef.current;
      if (!h || events.length === 0) return;
      const nextIdx = Math.min(events.length - 1, eventIndexRef.current + steps);
      const leadSec = steps > 1 ? 0.35 : 0.15;
      const t = Math.max(0, events[nextIdx].time - leadSec);

      waitingRef.current = false;
      matchedSetRef.current = new Set();
      eventIndexRef.current = nextIdx;
      setCurrentIndex(nextIdx);
      setIsWaiting(false);
      setMatchedMidis(new Set());
      synthRef.current?.stopAll();
      h.seek(t);
      lastSynthTimeRef.current = t;
      setCurrentTime(t);
    },
    [getHandle, advancePastCurrentEvent]
  );

  const handleSkipForward = useCallback(() => {
    handleStepForward(1);
  }, [handleStepForward]);

  const handleJumpToFullEvent = useCallback(
    (fullIdx: number) => {
      const indices = fullEventIndicesRef.current;
      const events = eventsRef.current;
      if (events.length === 0) return;
      let filteredIdx = indices.findIndex((fi) => fi >= fullIdx);
      if (filteredIdx === -1) filteredIdx = events.length - 1;

      const ev = events[filteredIdx];
      if (!ev) return;
      const t = Math.max(0, ev.time - 0.15);
      const h = getHandle();
      synthRef.current?.stopAll();
      h?.seek(t);
      lastSynthTimeRef.current = t;
      setCurrentTime(t);
      eventIndexRef.current = filteredIdx;
      waitingRef.current = false;
      matchedSetRef.current = new Set();
      setCurrentIndex(filteredIdx);
      setIsWaiting(false);
      setMatchedMidis(new Set());
    },
    [getHandle]
  );

  const handleToggleLoopLast10 = useCallback(() => {
    const events = eventsRef.current;
    if (events.length === 0) return;

    if (loopRef.current.active) {
      loopRef.current = { aIndex: null, bIndex: null, active: false };
      setLoopUi({ aIndex: null, bIndex: null, active: false });
      return;
    }

    const bIdx = Math.min(events.length - 1, eventIndexRef.current);
    const aIdx = Math.max(0, bIdx - settingsRef.current.stepBackCount + 1);
    loopRef.current = { aIndex: aIdx, bIndex: bIdx, active: true };
    setLoopUi({ aIndex: aIdx, bIndex: bIdx, active: true });

    const h = getHandle();
    if (h) {
      waitingRef.current = false;
      matchedSetRef.current = new Set();
      eventIndexRef.current = aIdx;
      setCurrentIndex(aIdx);
      setIsWaiting(false);
      setMatchedMidis(new Set());
      const t = Math.max(0, events[aIdx].time - 0.6);
      synthRef.current?.stopAll();
      h.seek(t);
      lastSynthTimeRef.current = t;
      Promise.resolve(h.play()).catch(() => undefined);
      setIsPlaying(true);
    }
  }, [getHandle]);

  const seekFromClientX = (el: HTMLDivElement, clientX: number) => {
    if (song.duration <= 0) return;
    const rect = el.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    seekToTime(ratio * song.duration);
  };

  const handleTimelinePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    scrubbingTimelineRef.current = e.pointerId;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore capture errors on synthetic events
    }
    seekFromClientX(e.currentTarget, e.clientX);
  };

  const handleTimelinePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (scrubbingTimelineRef.current !== e.pointerId) return;
    seekFromClientX(e.currentTarget, e.clientX);
  };

  const handleTimelinePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (scrubbingTimelineRef.current === e.pointerId) {
      scrubbingTimelineRef.current = null;
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore release errors
      }
    }
  };

  const handleCycleSpeed = () => {
    const idx = SPEED_OPTIONS.findIndex((r) => Math.abs(r - settings.playbackRate) < 0.01);
    const next = SPEED_OPTIONS[(idx + 1) % SPEED_OPTIONS.length];
    onUpdateSettings({ playbackRate: next });
  };

  const handleCycleHand = () => {
    const idx = HAND_CYCLE.findIndex((item) => item.value === settings.handFilter);
    const next = HAND_CYCLE[(idx + 1) % HAND_CYCLE.length].value;
    onUpdateSettings({ handFilter: next });
  };

  // Desktop keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      if (e.code === 'Space') {
        e.preventDefault();
        handleTogglePlay();
      } else if (e.code === 'ArrowLeft' && e.shiftKey) {
        e.preventDefault();
        handleStepBack(settingsRef.current.stepBackCount);
      } else if (e.code === 'KeyR') {
        e.preventDefault();
        handleStepBack(settingsRef.current.stepBackCount);
      } else if (e.code === 'ArrowLeft') {
        e.preventDefault();
        handleStepBack(1);
      } else if (e.code === 'ArrowRight' && e.shiftKey) {
        e.preventDefault();
        handleStepForward(settingsRef.current.stepBackCount);
      } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        handleSkipForward();
      } else if (e.code === 'KeyL') {
        e.preventDefault();
        handleToggleLoopLast10();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleTogglePlay, handleStepBack, handleStepForward, handleSkipForward, handleToggleLoopLast10]);

  const currentEvent = filteredEvents[currentIndex];
  const expectedMidisSet = useMemo(
    () => new Set<number>(currentEvent ? currentEvent.notes.map((n) => n.midi) : []),
    [currentEvent]
  );

  const handLabel = HAND_CYCLE.find((h) => h.value === settings.handFilter)?.label ?? 'Beide';
  const progressPct = song.duration > 0 ? Math.min(100, (currentTime / song.duration) * 100) : 0;

  const loopRegionStyle = useMemo(() => {
    if (!loopUi.active || loopUi.aIndex === null || loopUi.bIndex === null || song.duration <= 0) {
      return null;
    }
    const aTime = filteredEvents[loopUi.aIndex]?.time ?? 0;
    const bTime = filteredEvents[loopUi.bIndex]?.time ?? song.duration;
    return {
      left: `${Math.max(0, (aTime / song.duration) * 100)}%`,
      width: `${Math.max(1, ((bTime - aTime) / song.duration) * 100)}%`,
    };
  }, [loopUi, filteredEvents, song.duration]);

  return (
    <div className="practice-shell">
      {/* Top Status Bar */}
      <header className="practice-topbar">
        <div className="practice-status-group">
          <button className="btn btn-sm btn-icon" onClick={onBack} aria-label="Zurück">
            <ArrowLeft size={18} />
          </button>

          <span className="event-counter">
            {Math.min(currentIndex + 1, filteredEvents.length)} / {filteredEvents.length}
          </span>

          {currentEvent && (
            <div className={`wait-pill${isWaiting ? '' : ' ready'}`}>
              <span>{isWaiting ? 'Warte:' : 'Nächste:'}</span>
              {currentEvent.notes.map((n) => {
                const isMatched = matchedMidis.has(n.midi);
                const liveDb = targetScores[n.midi];
                return (
                  <span
                    key={n.midi}
                    className={`wait-note-chip${isMatched ? ' matched' : ''}`}
                  >
                    {midiToNoteName(n.midi)}
                    {isMatched
                      ? '✓'
                      : isWaiting && micActive && liveDb !== undefined && liveDb > 0
                        ? ` · ${liveDb}dB`
                        : ''}
                  </span>
                );
              })}
            </div>
          )}

          {micActive && heardMidis.size > 0 && (
            <span className="heard-pill" title="Vom Mikrofon aktuell erkannte Töne">
              Höre:{' '}
              {Array.from(heardMidis)
                .slice(0, 2)
                .map((m) => midiToNoteName(m))
                .join(' ')}
            </span>
          )}
        </div>

        <div className="topbar-right">
          <button
            className={`mic-btn${micActive ? ' on' : ''}`}
            onClick={toggleMicrophone}
            disabled={micCalibrating}
            aria-label={micActive ? 'Mikrofon stoppen' : 'Mikrofon starten'}
          >
            {micActive ? <Mic size={16} /> : <MicOff size={16} />}
            <span>{micCalibrating ? 'Kalibriere…' : micActive ? 'Mikro an' : 'Mikro aus'}</span>
            {micActive && (
              <span className="mic-meter" aria-hidden="true">
                <div className="mic-meter-fill" style={{ width: `${Math.round(micLevel * 100)}%` }} />
              </span>
            )}
          </button>

          <button
            className="btn btn-sm btn-icon"
            onClick={() => setShowMicModal(true)}
            title="Mikrofon- & Wait-Mode-Einstellungen"
            aria-label="Einstellungen"
          >
            <Settings2 size={17} />
          </button>

          {onRecalibrate && (
            <button
              className="btn btn-sm btn-icon"
              onClick={onRecalibrate}
              title="Tastatur neu kalibrieren"
              aria-label="Neu kalibrieren"
            >
              <ScanSearch size={17} />
            </button>
          )}

          <button
            className="btn btn-sm btn-icon"
            onClick={() => exportSongJson(song)}
            title="Timeline als JSON exportieren"
            aria-label="JSON exportieren"
          >
            <Download size={17} />
          </button>
        </div>
      </header>

      {micError && (
        <div
          className="error-banner"
          role="alert"
          style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}
        >
          <span>{micError}</span>
          <button
            className="btn btn-sm btn-ghost"
            onClick={() => setMicError(null)}
            style={{ minHeight: 28, padding: '0 8px' }}
          >
            OK
          </button>
        </div>
      )}

      {settings.showSheetMusic && filteredEvents.length > 0 && (
        <div className="sheet-strip-container">
          {song.musicXml && preferOsmd ? (
            <OsmdSheetStrip
              musicXml={song.musicXml}
              currentIndex={fullEventIndex}
              handFilter={settings.handFilter}
              events={song.events}
              onFallback={handleOsmdFallback}
              onSelectFullEvent={handleJumpToFullEvent}
            />
          ) : (
            <SheetMusicStrip
              events={filteredEvents}
              currentIndex={currentIndex}
              isWaiting={isWaiting}
              matchedMidis={matchedMidis}
              handFilter={settings.handFilter}
              onSelectEvent={(idx) => {
                const ev = filteredEvents[idx];
                if (!ev) return;
                const h = getHandle();
                synthRef.current?.stopAll();
                h?.seek(Math.max(0, ev.time - 0.15));
                lastSynthTimeRef.current = Math.max(0, ev.time - 0.15);
                eventIndexRef.current = idx;
                waitingRef.current = false;
                matchedSetRef.current = new Set();
                setCurrentIndex(idx);
                setIsWaiting(false);
                setMatchedMidis(new Set());
              }}
            />
          )}
          {song.musicXml && (
            <button
              type="button"
              className="sheet-mode-toggle"
              onClick={() => setPreferOsmd((v) => !v)}
              title="Zwischen Original-Notenbild (OSMD) und Kompakt-Ansicht wechseln"
            >
              {preferOsmd ? 'Kompakt' : 'Original'}
            </button>
          )}
        </div>
      )}

      {/* Main Stage */}
      <main className="practice-stage">
        {videoUrl ? (
          <video
            ref={videoRef}
            src={videoUrl}
            playsInline
            muted={effectiveMuted}
            onLoadedMetadata={() => {
              const v = videoRef.current;
              if (v) {
                v.playbackRate = settings.playbackRate;
                v.muted = effectiveMuted;
              }
            }}
            onClick={handleTogglePlay}
          />
        ) : (
          <DemoCanvasPlayer
            ref={demoHandleRef}
            song={song}
            expectedMidis={isWaiting ? expectedMidisSet : new Set()}
            matchedMidis={matchedMidis}
            heardMidis={heardMidis}
            handFilter={settings.handFilter}
            onKeyPress={handleManualNoteHit}
            onScrubDelta={handleScrubDelta}
          />
        )}

        {isWaiting && currentEvent && (
          <div className="stage-wait-overlay">
            <span>Spiele:</span>
            {currentEvent.notes.map((n) => (
              <span
                key={n.midi}
                className={`wait-note-chip${matchedMidis.has(n.midi) ? ' matched' : ''}`}
              >
                {midiToNoteName(n.midi)}
                {matchedMidis.has(n.midi) ? ' ✓' : ''}
              </span>
            ))}
            {!videoUrl && !micActive && (
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                style={{ pointerEvents: 'auto', minHeight: 24, padding: '0 6px', color: 'var(--amber)' }}
                onClick={() => synthRef.current?.playChord(currentEvent.notes.map((n) => n.midi), 1.0)}
                title="Akkord vorhören"
                aria-label="Akkord vorhören"
              >
                <Volume2 size={15} />
              </button>
            )}
          </div>
        )}

        {loopUi.active && loopUi.aIndex !== null && loopUi.bIndex !== null && (
          <div className="stage-loop-badge">
            Loop {loopUi.aIndex + 1}–{loopUi.bIndex + 1}
          </div>
        )}

        {!micActive && !listenMode && (
          <div className="stage-mic-prompt">
            <span>Aktiviere das Mikrofon für akustisches Wait-Mode-Üben</span>
            <button className="btn btn-sm btn-emerald" onClick={toggleMicrophone}>
              <Mic size={14} />
              Starten
            </button>
          </div>
        )}
      </main>

      {/* Draggable Seek Timeline */}
      <div className="timeline-row">
        <span className="timeline-time">{formatTime(currentTime)}</span>
        <div
          className="timeline-bar"
          onPointerDown={handleTimelinePointerDown}
          onPointerMove={handleTimelinePointerMove}
          onPointerUp={handleTimelinePointerUp}
          onPointerCancel={handleTimelinePointerUp}
          role="slider"
          aria-label="Fortschritt"
          aria-valuenow={Math.round(currentTime)}
          aria-valuemin={0}
          aria-valuemax={Math.round(song.duration)}
        >
          <div className="timeline-track">
            {loopRegionStyle && <div className="timeline-loop-region" style={loopRegionStyle} />}
            <div className="timeline-progress" style={{ width: `${progressPct}%` }} />
            <div className="timeline-thumb" style={{ left: `${progressPct}%` }} />
          </div>
        </div>
        <span className="timeline-time">{formatTime(song.duration)}</span>
      </div>

      {/* Optional Interactive Mini Keyboard (only for local video mode when toggled on) */}
      {videoUrl && showMiniKeyboard && (
        <MiniKeyboard
          startMidi={song.calibration.startMidi}
          endMidi={song.calibration.endMidi}
          expectedMidis={expectedMidisSet}
          matchedMidis={matchedMidis}
          heardMidis={heardMidis}
          zoomed={keyboardZoom}
          onToggleZoom={() => setKeyboardZoom((z) => !z)}
          onKeyPress={handleManualNoteHit}
        />
      )}

      {/* Bottom Touch Control Dock */}
      <footer className="practice-dock">
        <div className="dock-group">
          <button
            className="btn btn-rewind-10"
            onClick={() => handleStepBack(settings.stepBackCount)}
            title={`Um ${settings.stepBackCount} Schritte zurückspringen (Taste R)`}
          >
            <RotateCcw size={18} />
            -{settings.stepBackCount}
          </button>

          <button
            className="btn btn-icon"
            onClick={() => handleStepBack(1)}
            title="1 Schritt zurück (←)"
            aria-label="1 Schritt zurück"
          >
            <SkipBack size={18} />
          </button>

          <button
            className="btn btn-primary"
            onClick={handleTogglePlay}
            style={{ minWidth: 96 }}
          >
            {isPlaying && !isWaiting ? <Pause size={18} /> : <Play size={18} />}
            {isWaiting ? 'Weiter' : isPlaying ? 'Pause' : 'Start'}
          </button>

          <button
            className="btn btn-icon"
            onClick={handleSkipForward}
            title="Überspringen (→)"
            aria-label="Nächste Note"
          >
            <SkipForward size={18} />
          </button>

          <button
            className="btn btn-sm"
            onClick={() => handleStepForward(settings.stepBackCount)}
            title={`Um ${settings.stepBackCount} Schritte vorspringen (Shift+→)`}
            aria-label={`${settings.stepBackCount} Schritte vorspringen`}
          >
            +{settings.stepBackCount}
          </button>
        </div>

        <div className="dock-group">
          <button
            className={`btn btn-sm${loopUi.active ? ' pill-active-violet' : ''}`}
            onClick={handleToggleLoopLast10}
            title="Letzte 10 Noten wiederholen (L)"
          >
            <Repeat size={15} />
            {loopUi.active ? 'Loop aus' : 'Loop 10'}
          </button>

          <button
            className={`btn btn-sm${settings.handFilter !== 'both' ? ' pill-active' : ''}`}
            onClick={handleCycleHand}
            title="Hand-Filter umschalten"
          >
            <Hand size={15} />
            {handLabel}
          </button>

          <button className="btn btn-sm" onClick={handleCycleSpeed} title="Abspieltempo ändern">
            {settings.playbackRate.toFixed(2).replace(/\.00$/, '')}x
          </button>

          {videoUrl && (
            <button
              className={`btn btn-sm${showMiniKeyboard ? ' pill-active' : ''}`}
              onClick={() => setShowMiniKeyboard((v) => !v)}
              title="Zusätzliche Mini-Klaviatur ein-/ausblenden"
            >
              <Piano size={15} />
              Tastatur
            </button>
          )}

          <button
            className={`btn btn-sm${settings.showSheetMusic ? ' pill-active' : ''}`}
            onClick={() => onUpdateSettings({ showSheetMusic: !settings.showSheetMusic })}
            title="Notenblatt oben ein-/ausblenden"
          >
            <Music size={15} />
            Noten
          </button>

          <button
            className="btn btn-sm"
            onClick={() => {
              getHandle()?.pause();
              setIsPlaying(false);
              setShowHandEditor(true);
            }}
            title="Linke/Rechte Hand manuell korrigieren & neu berechnen"
          >
            <Pencil size={14} />
            Hände
          </button>

          <button
            className={`btn btn-sm${listenMode ? ' pill-active-emerald' : ''}`}
            onClick={handleToggleListenMode}
            title="Stück komplett anhören (mit Klavierklang, ohne Wait-Mode)"
          >
            <Headphones size={15} />
            {listenMode ? 'Anhört' : 'Anhören'}
          </button>

          <button
            className={`btn btn-sm${settings.waitModeEnabled ? ' pill-active-amber' : ''}`}
            onClick={() => {
              const next = !settings.waitModeEnabled;
              onUpdateSettings({ waitModeEnabled: next });
              if (!next && waitingRef.current) {
                waitingRef.current = false;
                setIsWaiting(false);
                Promise.resolve(getHandle()?.play()).catch(() => undefined);
                setIsPlaying(true);
              }
            }}
          >
            Wait {settings.waitModeEnabled ? 'An' : 'Aus'}
          </button>

          <button
            className="btn btn-sm btn-icon"
            onClick={() => {
              if (settings.waitModeEnabled && settings.muteVideoInWaitMode) {
                onUpdateSettings({ muteVideoInWaitMode: false });
                setVideoMutedManual(false);
              } else {
                setVideoMutedManual((m) => !m);
              }
            }}
            title={effectiveMuted ? 'Video-Ton einschalten' : 'Video stummschalten'}
            aria-label="Video-Ton"
          >
            {effectiveMuted ? <VolumeX size={16} /> : <Volume2 size={16} />}
          </button>
        </div>
      </footer>

      {showMicModal && (
        <MicControlsModal
          micActive={micActive}
          micError={micError}
          micLevel={micLevel}
          hasNoiseCalibration={hasNoiseCalib}
          settings={settings}
          midiStatus={midiStatus}
          onToggleMic={toggleMicrophone}
          onCalibrateNoise={handleCalibrateNoise}
          onUpdateSettings={onUpdateSettings}
          onClose={() => setShowMicModal(false)}
        />
      )}

      {showHandEditor && (
        <HandEditorModal
          song={song}
          currentIndex={currentIndex}
          onSave={(updated) => onUpdateSong(updated)}
          onClose={() => setShowHandEditor(false)}
        />
      )}
    </div>
  );
};
