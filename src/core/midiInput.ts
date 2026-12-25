export interface MidiStatus {
  supported: boolean;
  connectedDevices: string[];
}

export type MidiNoteCallback = (midi: number, velocity: number) => void;

/**
 * Lightweight optional Web MIDI listener for users who occasionally connect
 * a USB/Bluetooth MIDI keyboard. Silently degrades when unsupported.
 */
export class OptionalMidiInput {
  private midiAccess: MIDIAccess | null = null;
  private onNoteOn: MidiNoteCallback;
  private onStatusChange: (status: MidiStatus) => void;

  constructor(onNoteOn: MidiNoteCallback, onStatusChange: (status: MidiStatus) => void) {
    this.onNoteOn = onNoteOn;
    this.onStatusChange = onStatusChange;
  }

  async init(): Promise<void> {
    if (typeof navigator === 'undefined' || !('requestMIDIAccess' in navigator)) {
      this.onStatusChange({ supported: false, connectedDevices: [] });
      return;
    }

    try {
      const access = await navigator.requestMIDIAccess();
      this.midiAccess = access;
      this.bindInputs();
      access.onstatechange = () => this.bindInputs();
    } catch {
      this.onStatusChange({ supported: false, connectedDevices: [] });
    }
  }

  private bindInputs(): void {
    if (!this.midiAccess) return;
    const names: string[] = [];
    for (const input of this.midiAccess.inputs.values()) {
      if (input.state === 'connected') {
        names.push(input.name || 'MIDI-Keyboard');
        input.onmidimessage = (event: MIDIMessageEvent) => {
          const data = event.data;
          if (!data || data.length < 3) return;
          const status = data[0] & 0xf0;
          const note = data[1];
          const velocity = data[2];
          if (status === 0x90 && velocity > 0) {
            this.onNoteOn(note, velocity);
          }
        };
      }
    }
    this.onStatusChange({ supported: true, connectedDevices: names });
  }

  dispose(): void {
    if (this.midiAccess) {
      for (const input of this.midiAccess.inputs.values()) {
        input.onmidimessage = null;
      }
      this.midiAccess.onstatechange = null;
      this.midiAccess = null;
    }
  }
}
