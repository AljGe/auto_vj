/* AudioWorklet capture processor. Plain JavaScript: loaded through ?raw. */

class CaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.firstFrame = -1;
  }

  process(inputs) {
    const input = inputs[0];
    // Nothing connected: post nothing, so the analysis does not run on
    // silence. The position keeps counting context frames, so the pipeline
    // sees the hole and starts a new stream when a source arrives.
    if (!input || input.length === 0 || !input[0]) return true;
    if (this.firstFrame < 0) {
      this.firstFrame = currentFrame;
      this.port.postMessage({ type: 'origin', contextTime: this.firstFrame / sampleRate });
    }
    // One buffer per quantum is unavoidable: it is transferred, not copied.
    const mono = new Float32Array(128);
    const left = input[0];
    if (input.length > 1 && input[1]) {
      const right = input[1];
      for (let i = 0; i < 128; i++) mono[i] = 0.5 * (left[i] + right[i]);
    } else {
      mono.set(left);
    }
    this.port.postMessage({ type: 'q', samples: mono, pos: currentFrame - this.firstFrame }, [mono.buffer]);
    return true;
  }
}

registerProcessor('autovj-capture', CaptureProcessor);
