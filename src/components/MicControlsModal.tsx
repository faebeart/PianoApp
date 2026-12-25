import React, { useState } from 'react';
import { Mic, MicOff, Piano, SlidersHorizontal, Volume2, VolumeX, X } from 'lucide-react';
import type { PracticeSettings } from '../types';
import type { MidiStatus } from '../core/midiInput';

interface MicControlsModalProps {
  micActive: boolean;
  micError: string | null;
  micLevel: number;
  hasNoiseCalibration: boolean;
  settings: PracticeSettings;
  midiStatus: MidiStatus;
  onToggleMic: () => void;
  onCalibrateNoise: () => Promise<void>;
  onUpdateSettings: (patch: Partial<PracticeSettings>) => void;
  onClose: () => void;
}

export const MicControlsModal: React.FC<MicControlsModalProps> = ({
  micActive,
  micError,
  micLevel,
  hasNoiseCalibration,
  settings,
  midiStatus,
  onToggleMic,
  onCalibrateNoise,
  onUpdateSettings,
  onClose,
}) => {
  const [calibrating, setCalibrating] = useState(false);

  const handleCalibrate = async () => {
    setCalibrating(true);
    try {
      await onCalibrateNoise();
    } finally {
      setCalibrating(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <div className="modal-header">
          <h3>
            <SlidersHorizontal size={18} />
            Mikrofon &amp; Wait-Mode
          </h3>
          <button className="btn btn-sm btn-icon btn-ghost" onClick={onClose} aria-label="Schließen">
            <X size={18} />
          </button>
        </div>

        <div className="setting-row-inline">
          <div>
            <div className="setting-label">Mikrofon-Erkennung</div>
            <div className="setting-hint">
              {micActive ? 'Aktiv – hört dein Klavier ab' : 'Ausgeschaltet'}
            </div>
          </div>
          <button
            className={`btn btn-sm ${micActive ? 'btn-danger' : 'btn-emerald'}`}
            onClick={onToggleMic}
          >
            {micActive ? <MicOff size={16} /> : <Mic size={16} />}
            {micActive ? 'Stoppen' : 'Starten'}
          </button>
        </div>

        {micError && <div className="error-banner">{micError}</div>}

        <div className="setting-row">
          <div className="setting-label">Live-Pegel</div>
          <div className="level-bar-lg">
            <div style={{ width: `${Math.round(micLevel * 100)}%` }} />
          </div>
        </div>

        <div className="setting-row-inline">
          <div>
            <div className="setting-label">Raumgeräusch kalibrieren</div>
            <div className="setting-hint">
              {hasNoiseCalibration
                ? 'Kalibriert – Hintergrundrauschen wird gefiltert.'
                : '1 Sekunde still sein, damit Grundrauschen ausgeblendet wird.'}
            </div>
          </div>
          <button
            className="btn btn-sm"
            disabled={!micActive || calibrating}
            onClick={handleCalibrate}
          >
            {calibrating ? 'Misst…' : 'Kalibrieren'}
          </button>
        </div>

        <div className="setting-row">
          <label className="setting-row-inline" htmlFor="sens-slider">
            <span className="setting-label">Empfindlichkeit (SNR-Schwelle)</span>
            <span style={{ color: 'var(--cyan)', fontWeight: 700, fontSize: '0.86rem' }}>
              {settings.sensitivityDb} dB
            </span>
          </label>
          <input
            id="sens-slider"
            type="range"
            min={6}
            max={26}
            step={1}
            value={settings.sensitivityDb}
            onChange={(e) => onUpdateSettings({ sensitivityDb: Number(e.target.value) })}
            style={{ accentColor: 'var(--cyan)' }}
          />
          <div className="setting-hint">
            Standard: 12 dB. Reagiert nicht? Wert senken (z.&nbsp;B. 8–10 dB). Springt zu leicht weiter? Wert erhöhen.
          </div>
        </div>

        <div className="setting-row">
          <label className="setting-row-inline" htmlFor="gate-slider">
            <span className="setting-label">Lautstärke-Filter (Noise Gate)</span>
            <span style={{ color: 'var(--cyan)', fontWeight: 700, fontSize: '0.86rem' }}>
              {settings.noiseGateDb} dB
            </span>
          </label>
          <input
            id="gate-slider"
            type="range"
            min={-78}
            max={-48}
            step={1}
            value={settings.noiseGateDb}
            onChange={(e) => onUpdateSettings({ noiseGateDb: Number(e.target.value) })}
            style={{ accentColor: 'var(--cyan)' }}
          />
          <div className="setting-hint">
            Ignoriert leises Raumrauschen. Höher (z.&nbsp;B. -58 dB) = strenger gegen Hintergrundgeräusche.
          </div>
        </div>

        <div className="setting-row-inline">
          <div>
            <div className="setting-label">Oktav-Toleranz (flexibel)</div>
            <div className="setting-hint">
              Erkennt den richtigen Ton auch eine Oktave höher/tiefer (hilfreich bei kleinen Handy-Mikrofonen im Bass).
            </div>
          </div>
          <button
            className={`btn btn-sm ${settings.octaveFlexible ? 'pill-active' : ''}`}
            onClick={() => onUpdateSettings({ octaveFlexible: !settings.octaveFlexible })}
          >
            {settings.octaveFlexible ? 'An' : 'Aus'}
          </button>
        </div>

        <div className="setting-row">
          <span className="setting-label">Akkord-Toleranz</span>
          <div className="segmented">
            <button
              type="button"
              className={settings.toleranceMode === 'balanced' ? 'active' : ''}
              onClick={() => onUpdateSettings({ toleranceMode: 'balanced' })}
            >
              Ausgewogen (empfohlen)
            </button>
            <button
              type="button"
              className={settings.toleranceMode === 'strict' ? 'active' : ''}
              onClick={() => onUpdateSettings({ toleranceMode: 'strict' })}
            >
              Streng
            </button>
          </div>
        </div>

        <div className="setting-row-inline">
          <div>
            <div className="setting-label">Video-Ton im Wait-Mode stumm</div>
            <div className="setting-hint">Verhindert Echo-Fehltreffer durch Lautsprecher.</div>
          </div>
          <button
            className={`btn btn-sm ${settings.muteVideoInWaitMode ? 'pill-active-emerald' : ''}`}
            onClick={() =>
              onUpdateSettings({ muteVideoInWaitMode: !settings.muteVideoInWaitMode })
            }
          >
            {settings.muteVideoInWaitMode ? <VolumeX size={16} /> : <Volume2 size={16} />}
            {settings.muteVideoInWaitMode ? 'Stumm' : 'An'}
          </button>
        </div>

        <div className="info-banner">
          <Piano size={16} style={{ flexShrink: 0, marginTop: 2 }} />
          <div>
            <strong>Optional: MIDI</strong> –{' '}
            {!midiStatus.supported
              ? 'Dieser Browser unterstützt kein Web MIDI (akustisches Mikrofon ist aktiv).'
              : midiStatus.connectedDevices.length > 0
                ? `Verbunden: ${midiStatus.connectedDevices.join(', ')}`
                : 'Kein USB-Keyboard verbunden (nutze das Mikrofon).'}
          </div>
        </div>

        <button className="btn btn-primary" onClick={onClose}>
          Fertig
        </button>
      </div>
    </div>
  );
};
