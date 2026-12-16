import type { MidiDevice } from './store';

/** Web MIDI ports: device lists, selection, message forwarding. */
export class MidiPorts {
  private access: MIDIAccess | null = null;
  private input: MIDIInput | null = null;
  private output: MIDIOutput | null = null;
  onMessage: (status: number, data: number[]) => void = () => {};
  onDevices: (inputs: MidiDevice[], outputs: MidiDevice[]) => void = () => {};

  get enabled(): boolean {
    return this.access !== null;
  }

  async requestAccess(): Promise<void> {
    if (!navigator.requestMIDIAccess) {
      throw new Error('Web MIDI is not available in this browser. Safari has no Web MIDI; use Chrome or Edge.');
    }
    this.access = await navigator.requestMIDIAccess({ sysex: false });
    this.access.onstatechange = () => this.emitDevices();
    this.emitDevices();
  }

  list(): { inputs: MIDIInput[]; outputs: MIDIOutput[] } {
    if (!this.access) return { inputs: [], outputs: [] };
    return {
      inputs: Array.from(this.access.inputs.values()),
      outputs: Array.from(this.access.outputs.values()),
    };
  }

  selectInput(id: string | null): void {
    if (this.input) this.input.onmidimessage = null;
    this.input = null;
    if (!this.access || !id) return;
    const input = this.access.inputs.get(id) ?? null;
    if (!input) return;
    input.onmidimessage = (event: MIDIMessageEvent) => {
      const bytes = event.data;
      if (!bytes || bytes.length === 0) return;
      this.onMessage(bytes[0], Array.from(bytes.slice(1)));
    };
    this.input = input;
  }

  selectOutput(id: string | null): void {
    this.output = null;
    if (!this.access || !id) return;
    this.output = this.access.outputs.get(id) ?? null;
  }

  send(bytes: number[], timestamp?: number): void {
    if (!this.output) return;
    try {
      this.output.send(bytes, timestamp);
    } catch {
      /* a port can disappear mid-show */
    }
  }

  private emitDevices(): void {
    const { inputs, outputs } = this.list();
    this.onDevices(
      inputs.map((i) => ({ id: i.id, name: i.name ?? i.id })),
      outputs.map((o) => ({ id: o.id, name: o.name ?? o.id })),
    );
  }
}
