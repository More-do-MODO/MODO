import { Utterance } from "./utterance.js";

class VoiceProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.turn = new Utterance(sampleRate);
    this.port.onmessage = ({data}) => {
      if (data === "finish") { if (this.listening && this.turn.finish()) this.send("audio"); return; } // "다 말했어요"
      if (data !== "listen") return;
      this.turn.reset();
      this.last = "";
      this.listening = true;
    };
  }
  send(type) { // 녹음 끝을 알리기
    this.listening = false;
    const samples = type === "audio" ? this.turn.samples() : null;
    this.port.postMessage({type,samples}, samples ? [samples.buffer] : []);
  }
  process(inputs) {
    // Never copy mic input to the speaker output.
    if (!this.listening) return true;
    const frame = inputs[0]?.[0];
    if (!frame) return true;
    const type = this.turn.push(frame);
    if (type === "audio" || type === "timeout") this.send(type);
    else {
      const {speaking,silent,length,elapsed} = this.turn;
      const seconds = Math.ceil(30 - (speaking ? length : elapsed)/sampleRate);
      const quiet = Math.floor(silent/sampleRate);
      const key = (speaking ? 1000 : 0) + seconds*10 + quiet;
      if (this.last !== key) {
        this.port.postMessage({type:"tick",speaking,seconds,quiet});
        this.last = key;
      }
    }
    return true;
  }
}
registerProcessor("modo-voice",VoiceProcessor);
