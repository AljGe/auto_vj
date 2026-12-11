/* AudioWorklet capture processor. Plain JavaScript: loaded through ?raw, after StreamResampler's source. */

const ANALYSIS_RATE = 22050;

class CaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.firstFrame = -1;
    this.envPort = null;
    // The context runs at the device rate; downsampling here avoids the browser's
    // cross-rate MediaStream resampler (about 10 ms of extra latency and jitter).
    this.resampler = sampleRate === ANALYSIS_RATE ? null : new StreamResampler(sampleRate, ANALYSIS_RATE);
    this.nextInput = -1;
    this.mono = new Float32Array(128);
    this.port.onmessage = (event) => {
      const data = event.data;
      if (data && data.type === 'envPort' && data.port) {
        if (this.envPort) this.envPort.close();
        this.envPort = data.port;
        if (this.firstFrame >= 0) {
          this.envPort.postMessage({ type: 'origin', contextTime: this.firstFrame / sampleRate });
        }
      }
    };
  }

  /** Post one 22.05 kHz quantum; `pos` counts analysis samples from the origin. */
  send(block, pos) {
    if (this.envPort) {
      const envMono = new Float32Array(block);
      this.envPort.postMessage({ type: 'q', samples: envMono, pos }, [envMono.buffer]);
    }
    // One buffer per quantum is unavoidable: it is transferred, not copied.
    const mono = new Float32Array(block);
    this.port.postMessage({ type: 'q', samples: mono, pos }, [mono.buffer]);
  }

  process(inputs) {
    const input = inputs[0];
    // Nothing connected: post nothing, so the analysis does not run on
    // silence. The position keeps counting context frames, so the pipeline
    // sees the hole and starts a new stream when a source arrives.
    if (!input || input.length === 0 || !input[0]) return true;
    if (this.firstFrame < 0) {
      this.firstFrame = currentFrame;
      const originMsg = { type: 'origin', contextTime: this.firstFrame / sampleRate };
      this.port.postMessage(originMsg);
      if (this.envPort) this.envPort.postMessage(originMsg);
    }
    const mono = this.mono;
    const left = input[0];
    if (input.length > 1 && input[1]) {
      const right = input[1];
      for (let i = 0; i < 128; i++) mono[i] = 0.5 * (left[i] + right[i]);
    } else {
      mono.set(left);
    }
    const rel = currentFrame - this.firstFrame;
    if (!this.resampler) {
      this.send(mono, rel);
      return true;
    }
    if (rel !== this.nextInput) this.resampler.reset(rel);
    this.nextInput = rel + 128;
    this.resampler.push(mono, (block, outIndex) => this.send(block, outIndex));
    return true;
  }
}

registerProcessor('autovj-capture', CaptureProcessor);
