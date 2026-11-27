/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { isAndroid } from "./platform";

export class AudioStreamer {
  private inputContext: AudioContext | null = null;
  private outputContext: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private processor: ScriptProcessorNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private isProcessing = false;
  private audioQueue: Float32Array[] = [];
  private isPlaying = false;
  private sampleRate = 24000; // Model output rate
  private inputSampleRate = 16000; // Model input rate

  constructor() {}

  async startCapturing(onAudioData: (base64Data: string) => void) {
    if (this.isProcessing) return;

    // Many Android WebViews reject forced 16kHz sample rate with NotSupportedError.
    // Fall back to native hardware sample rate and downsample in software.
    try {
      this.inputContext = new AudioContext({ sampleRate: this.inputSampleRate });
    } catch {
      this.inputContext = new AudioContext();
    }

    if (this.inputContext.state === "suspended") {
      await this.inputContext.resume();
    }

    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
    this.source = this.inputContext.createMediaStreamSource(this.stream);

    const actualSampleRate = this.inputContext.sampleRate;

    // Try modern AudioWorklet on desktop/browsers.
    // On Android WebViews, blob-URL worklet modules are often blocked by CSP or hang,
    // so we use the proven ScriptProcessorNode on Android for instant 0ms startup.
    let useWorklet = false;
    if (!isAndroid() && this.inputContext.audioWorklet) {
      try {
        const workletCode = `
class AriaCapture extends AudioWorkletProcessor {
  constructor() { super(); this._buf = []; this._count = 0; }
  process(inputs) {
    const ch = inputs[0]?.[0];
    if (!ch) return true;
    // Accumulate ~2048 samples (~128ms at 16kHz) before posting to reduce overhead
    this._buf.push(new Float32Array(ch));
    this._count += ch.length;
    if (this._count >= 2048) {
      const merged = new Float32Array(this._count);
      let off = 0;
      for (const b of this._buf) { merged.set(b, off); off += b.length; }
      this.port.postMessage(merged.buffer, [merged.buffer]);
      this._buf = []; this._count = 0;
    }
    return true;
  }
}
registerProcessor('aria-capture', AriaCapture);`;
        const blob = new Blob([workletCode], { type: "application/javascript" });
        const url = URL.createObjectURL(blob);
        await this.inputContext.audioWorklet.addModule(url);
        URL.revokeObjectURL(url);

        this.workletNode = new AudioWorkletNode(this.inputContext, "aria-capture");
        this.workletNode.port.onmessage = (e) => {
          if (!this.isProcessing) return;
          const rawInput = new Float32Array(e.data);
          const inputData = actualSampleRate === 16000
            ? rawInput
            : this.downsample(rawInput, actualSampleRate, 16000);
          const pcm16Data = this.float32ToInt16(inputData);
          const base64Data = this.arrayBufferToBase64(pcm16Data.buffer);
          onAudioData(base64Data);
        };

        this.source.connect(this.workletNode);
        // AudioWorklet doesn't need to connect to destination
        useWorklet = true;
      } catch (e) {
        console.warn("[Aria] AudioWorklet init failed, falling back to ScriptProcessor:", e);
      }
    }

    if (!useWorklet) {
      // Reduced buffer from 4096 to 2048 for lower latency (~128ms vs ~256ms)
      this.processor = this.inputContext.createScriptProcessor(2048, 1, 1);

      this.processor.onaudioprocess = (e) => {
        if (!this.isProcessing) return;

        const rawInput = e.inputBuffer.getChannelData(0);
        const inputData = actualSampleRate === 16000
          ? rawInput
          : this.downsample(rawInput, actualSampleRate, 16000);
        const pcm16Data = this.float32ToInt16(inputData);
        const base64Data = this.arrayBufferToBase64(pcm16Data.buffer);
        onAudioData(base64Data);
      };

      this.source.connect(this.processor);
      // Route through a muted gain node (gain=0) so the ScriptProcessor runs
      // without feeding microphone audio back into the speakers (which causes echo/doubling).
      const muteGain = this.inputContext.createGain();
      muteGain.gain.value = 0;
      this.processor.connect(muteGain);
      muteGain.connect(this.inputContext.destination);
    }

    this.isProcessing = true;
  }

  private downsample(buffer: Float32Array, fromRate: number, toRate: number): Float32Array {
    if (fromRate === toRate) return buffer;
    const ratio = fromRate / toRate;
    const newLength = Math.round(buffer.length / ratio);
    const result = new Float32Array(newLength);
    let offsetResult = 0;
    let offsetBuffer = 0;
    while (offsetResult < result.length) {
      const nextOffsetBuffer = Math.round((offsetResult + 1) * ratio);
      let accum = 0;
      let count = 0;
      for (let i = offsetBuffer; i < nextOffsetBuffer && i < buffer.length; i++) {
        accum += buffer[i];
        count++;
      }
      result[offsetResult] = count > 0 ? accum / count : 0;
      offsetResult++;
      offsetBuffer = nextOffsetBuffer;
    }
    return result;
  }

  stopCapturing() {
    this.isProcessing = false;
    this.stream?.getTracks().forEach(track => track.stop());
    this.source?.disconnect();
    this.processor?.disconnect();
    this.workletNode?.disconnect();
    this.workletNode = null;
    this.inputContext?.close().catch(() => {});
    this.inputContext = null;
  }

  private activeSources: AudioBufferSourceNode[] = [];
  private nextStartTime = 0;

  addAudioChunk(base64Data: string) {
    if (!this.outputContext) {
      try {
        this.outputContext = new AudioContext({ sampleRate: this.sampleRate });
      } catch {
        this.outputContext = new AudioContext();
      }
    }

    if (this.outputContext.state === "suspended") {
      void this.outputContext.resume();
    }

    const arrayBuffer = this.base64ToArrayBuffer(base64Data);
    const int16Data = new Int16Array(arrayBuffer);
    const float32Data = this.int16ToFloat32(int16Data);

    const buffer = this.outputContext.createBuffer(1, float32Data.length, this.sampleRate);
    buffer.getChannelData(0).set(float32Data);

    const source = this.outputContext.createBufferSource();
    source.buffer = buffer;
    source.connect(this.outputContext.destination);

    // Precise timestamp scheduling: play seamlessly right after the previous chunk,
    // or immediately if this is the start of a response or if playback fell behind.
    const now = this.outputContext.currentTime;
    const startTime = Math.max(now, this.nextStartTime);
    source.start(startTime);
    this.nextStartTime = startTime + buffer.duration;

    this.activeSources.push(source);
    source.onended = () => {
      const idx = this.activeSources.indexOf(source);
      if (idx !== -1) this.activeSources.splice(idx, 1);
    };
  }

  stopPlayback() {
    for (const src of this.activeSources) {
      try {
        src.stop();
        src.disconnect();
      } catch {
        /* already stopped */
      }
    }
    this.activeSources = [];
    if (this.outputContext) {
      this.nextStartTime = this.outputContext.currentTime;
    } else {
      this.nextStartTime = 0;
    }
    this.isPlaying = false;
  }

  private float32ToInt16(buffer: Float32Array): Int16Array {
    const l = buffer.length;
    const buf = new Int16Array(l);
    for (let i = 0; i < l; i++) {
      const s = Math.max(-1, Math.min(1, buffer[i]));
      buf[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return buf;
  }

  private int16ToFloat32(buffer: Int16Array): Float32Array {
    const l = buffer.length;
    const buf = new Float32Array(l);
    for (let i = 0; i < l; i++) {
      buf[i] = buffer[i] / 0x8000;
    }
    return buf;
  }

  private arrayBufferToBase64(buffer: ArrayBuffer): string {
    let binary = '';
    const bytes = new Uint8Array(buffer);
    const len = bytes.byteLength;
    for (let i = 0; i < len; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary);
  }

  private base64ToArrayBuffer(base64: string): ArrayBuffer {
    const binaryString = atob(base64);
    const len = binaryString.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      bytes[i] = binaryString.charCodeAt(i);
    }
    return bytes.buffer;
  }
}
