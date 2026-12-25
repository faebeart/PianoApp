import React, { useCallback, useEffect, useState } from 'react';
import type { PracticeSettings, SongData } from './types';
import { createDemoSong } from './core/demoSong';
import {
  buildFileFingerprint,
  deleteSong,
  getSong,
  listSongs,
  loadSettings,
  parseSongJson,
  saveSettings,
  saveSong,
  stripVideoExtension,
} from './core/storage';
import { HomeView } from './components/HomeView';
import { CalibrationView } from './components/CalibrationView';
import { PracticeView } from './components/PracticeView';

type AppScreen = 'home' | 'calibrate' | 'practice';

export const App: React.FC = () => {
  const [screen, setScreen] = useState<AppScreen>('home');
  const [savedSongs, setSavedSongs] = useState<SongData[]>([]);
  const [settings, setSettings] = useState<PracticeSettings>(() => loadSettings());
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [activeVideoUrl, setActiveVideoUrl] = useState<string | null>(null);
  const [activeVideoTitle, setActiveVideoTitle] = useState<string>('');
  const [activeFingerprint, setActiveFingerprint] = useState<string>('');
  const [activeSong, setActiveSong] = useState<SongData | null>(null);

  const revokeActiveUrl = useCallback(() => {
    setActiveVideoUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
  }, []);

  const refreshSavedSongs = useCallback(async () => {
    const songs = await listSongs();
    setSavedSongs(songs);
  }, []);

  useEffect(() => {
    refreshSavedSongs();
  }, [refreshSavedSongs]);

  useEffect(() => {
    return () => {
      if (activeVideoUrl) URL.revokeObjectURL(activeVideoUrl);
    };
  }, [activeVideoUrl]);

  const handleUpdateSettings = useCallback((patch: Partial<PracticeSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      saveSettings(next);
      return next;
    });
  }, []);

  const handleSelectVideo = async (file: File) => {
    setErrorMessage(null);
    const fingerprint = buildFileFingerprint(file);
    const title = stripVideoExtension(file.name);
    const objectUrl = URL.createObjectURL(file);

    revokeActiveUrl();
    setActiveVideoUrl(objectUrl);
    setActiveVideoTitle(title);
    setActiveFingerprint(fingerprint);

    const existing = await getSong(fingerprint);
    if (existing && existing.events.length > 0) {
      setActiveSong(existing);
      setScreen('practice');
    } else {
      setActiveSong(existing);
      setScreen('calibrate');
    }
  };

  const handlePromptVideoForSong = (song: SongData, file: File) => {
    setErrorMessage(null);
    const objectUrl = URL.createObjectURL(file);
    revokeActiveUrl();
    setActiveVideoUrl(objectUrl);
    setActiveVideoTitle(song.title);
    setActiveFingerprint(song.fingerprint);
    setActiveSong(song);
    setScreen('practice');
  };

  const handleStartDemo = () => {
    setErrorMessage(null);
    revokeActiveUrl();
    const demo = createDemoSong();
    setActiveSong(demo);
    setActiveVideoTitle(demo.title);
    setActiveFingerprint(demo.fingerprint);
    setScreen('practice');
  };

  const handleImportJson = async (file: File) => {
    setErrorMessage(null);
    try {
      const text = await file.text();
      const parsed = parseSongJson(text);
      await saveSong(parsed);
      await refreshSavedSongs();
      setActiveSong(parsed);
      setActiveVideoTitle(parsed.title);
      setActiveFingerprint(parsed.fingerprint);
      revokeActiveUrl();
      setScreen('practice');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'JSON-Import fehlgeschlagen.');
    }
  };

  const handleCalibrationComplete = async (song: SongData) => {
    try {
      await saveSong(song);
      await refreshSavedSongs();
    } catch {
      // Allow practicing even if storage fails (e.g. private browsing quota).
    }
    setActiveSong(song);
    setScreen('practice');
  };

  const handleDeleteSong = async (fingerprint: string) => {
    try {
      await deleteSong(fingerprint);
      await refreshSavedSongs();
    } catch {
      setErrorMessage('Gespeicherter Eintrag konnte nicht gelöscht werden.');
    }
  };

  const handleGoHome = () => {
    setErrorMessage(null);
    setScreen('home');
  };

  if (screen === 'calibrate' && activeVideoUrl) {
    return (
      <CalibrationView
        videoUrl={activeVideoUrl}
        videoTitle={activeVideoTitle}
        fingerprint={activeFingerprint}
        initialCalibration={activeSong?.calibration}
        onCancel={handleGoHome}
        onComplete={handleCalibrationComplete}
      />
    );
  }

  if (screen === 'practice' && activeSong) {
    return (
      <PracticeView
        song={activeSong}
        videoUrl={activeVideoUrl}
        settings={settings}
        onUpdateSettings={handleUpdateSettings}
        onBack={handleGoHome}
        onRecalibrate={activeVideoUrl ? () => setScreen('calibrate') : undefined}
      />
    );
  }

  return (
    <HomeView
      savedSongs={savedSongs}
      errorMessage={errorMessage}
      onSelectVideo={handleSelectVideo}
      onStartDemo={handleStartDemo}
      onImportJson={handleImportJson}
      onDeleteSong={handleDeleteSong}
      onPromptVideoForSong={handlePromptVideoForSong}
    />
  );
};

export default App;
