/** Passes on what the microphone hears, a tenth of a second at a time. */
class MicrophoneCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buffer = new Float32Array(sampleRate / 10);
    this.length = 0;
    this.port.onmessage = () => {
      this.send();
      this.port.postMessage(null);
    };
  }

  send() {
    if (this.length) this.port.postMessage(this.buffer.slice(0, this.length));
    this.length = 0;
  }

  process([[channel]]) {
    for (const sample of channel ?? []) {
      this.buffer[this.length++] = sample;
      if (this.length === this.buffer.length) this.send();
    }
    return true;
  }
}

registerProcessor('microphone-capture', MicrophoneCapture);
