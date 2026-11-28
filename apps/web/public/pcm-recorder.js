// AudioWorklet: forwards raw mono PCM frames to the main thread (no lossy codec between the mic and ION).
class PCMRecorder extends AudioWorkletProcessor {
  process(inputs) { const ch = inputs[0] && inputs[0][0]; if (ch) this.port.postMessage(ch.slice(0)); return true; }
}
registerProcessor('pcm-recorder', PCMRecorder);
