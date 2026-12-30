// 마이크 소리에서 "사람 말"이 시작되고 끝나는 때를 찾아요.
// 소리가 크기만 해서는 말로 치지 않고, 목소리처럼 일정하게 떨리는 소리만 말로 봐요.
export const QUIET_SECONDS = 3; // 말이 끝난 뒤 이만큼 조용하면 전송해요

export function voiced(x) { // 40ms 소리 조각(초당 8000개)이 목소리처럼 떨리는지 보기
  let mean = 0; // 평균
  for (const v of x) mean += v / x.length; // 평균 구하기
  let dipped = false; // 닮은 정도가 한 번 떨어졌는지
  for (let lag = 1; lag <= 114; lag++) { // 조금씩 밀어서 자기 자신과 비교 (400Hz~70Hz)
    let both = 0, one = 0, two = 0; // 곱의 합, 앞뒤 크기
    for (let i = 0; i + lag < x.length; i++) { // 겹치는 부분
      const a = x[i] - mean, b = x[i + lag] - mean; // 두 값
      both += a * b; one += a * a; two += b * b; // 더하기
    } // 겹침 끝
    const same = both / (Math.sqrt(one * two) || 1); // 닮은 정도 (1이면 똑같음)
    if (same < 0.3) dipped = true; // 일단 달라졌다가
    else if (dipped && lag >= 20 && same > 0.55) return true; // 다시 닮아지면 반복되는 소리 = 목소리
  } // 밀기 끝
  return false; // 반복이 없으면 잡음
} // 판별 끝

// 첫 소리가 잘리지 않게 말 앞의 0.5초도 함께 보관해요.
export class Utterance {
  constructor(rate) {
    this.rate = rate; // 마이크의 초당 소리 개수
    this.step = Math.max(1, Math.floor(rate / 8000)); // 판별용으로 줄이는 비율
    this.window = new Float32Array(Math.round(rate / this.step * 0.04)); // 판별에 쓰는 40ms
    this.buffer = new Float32Array(30 * rate); // 최대 30초 보관
    this.recent = []; // 최근 2초의 소리 크기 (다시 들을 때도 기억해요)
    this.reset(); // 처음 상태로
  }
  reset() {
    this.pos = this.length = this.elapsed = this.silent = this.loud = this.run = 0; // 위치와 시간들
    this.energy = this.frames = this.sum = this.count = this.filled = 0; // 40ms를 모으는 값들
    this.speaking = false; // 말하는 중인지
    this.finished = false; // 끝났는지
    this.noise = 0.002; // 주변 소음 크기
    this.peak = 0; // 이번에 말한 목소리의 가장 큰 크기
  }
  push(input) {
    if (this.finished) return; // 끝났으면 무시
    const { rate, buffer } = this;
    const n = input.length;
    const first = Math.min(n,buffer.length-this.pos);
    buffer.set(input.subarray(0,first),this.pos);
    if (first < n) buffer.set(input.subarray(first),0);
    this.pos = (this.pos + n) % buffer.length;
    this.elapsed += n;
    this.length = Math.min(this.length+n, this.speaking ? buffer.length : Math.floor(rate/2));
    if (this.length >= buffer.length) return this.end("audio"); // 30초가 차면 전송
    let event; // 이번에 알릴 일
    for (const v of input) { // 소리를 하나씩
      this.energy += v*v; this.frames++; this.sum += v; // 크기와 값 모으기
      if (++this.count < this.step) continue; // 줄이는 비율만큼 모으기
      this.window[this.filled++] = this.sum / this.count; // 평균 내서 담기
      this.sum = this.count = 0; // 비우기
      if (this.filled === this.window.length) event = this.judge() || event; // 40ms가 차면 판단
      if (this.finished) break; // 끝났으면 그만
    }
    return event;
  }
  judge() { // 40ms마다 말인지 판단하기
    const { rate, frames } = this;
    const rms = Math.sqrt(this.energy / frames); // 소리 크기
    this.energy = this.frames = this.filled = 0; // 다음 조각 준비
    this.recent.push(rms); if (this.recent.length > 50) this.recent.shift(); // 최근 2초 기억
    const floor = this.recent.length === 50 ? Math.min(...this.recent) : 0; // 2초 내내 깔려 있는 소리
    const need = this.speaking
      ? Math.max(0.01, this.noise * 2, this.peak * 0.25) // 말하는 중: 내 목소리보다 훨씬 작은 소리(TV, 옆 사람)는 무시
      : Math.max(0.012, this.noise * 3); // 말 시작 전
    const loudEnough = rms >= need && rms >= floor * 1.6; // 크기가 늘 일정한 소리는 잡음
    const voice = loudEnough && voiced(this.window); // 크고 목소리처럼 떨리는지
    if (voice) this.peak = Math.max(this.peak, rms); // 가장 큰 목소리 기억
    if (!this.speaking) { // 아직 말 시작 전
      if (voice) this.loud += frames; // 목소리 시간 쌓기
      else {
        if (!loudEnough) this.noise += (rms - this.noise) * 0.1; // 조용할 때 소음 크기 익히기
        this.loud = Math.max(0, this.loud - frames / 2); // 잠깐 끊기면 조금만 줄이기
      }
      if (this.loud >= rate * 0.16) { this.speaking = true; return "speech"; } // 말 시작
      if (this.elapsed >= 30 * rate) return this.end("timeout"); // 30초 동안 말이 없음
      return;
    }
    this.run = voice ? this.run + frames : 0; // 목소리가 이어진 시간
    if (this.run >= rate * 0.12) this.silent = 0; // 이어지는 목소리만 "말하는 중"으로 인정 (딸깍, 쿵 소리는 무시)
    else this.silent += frames; // 그 밖에는 조용한 시간
    if (this.silent >= QUIET_SECONDS * rate) return this.end("audio"); // 충분히 조용하면 전송
  }
  end(type) { this.finished = true; return type; } // 끝내기
  finish() { return this.speaking && !this.finished ? this.end("audio") : undefined; } // "다 말했어요"를 누른 경우
  samples() {
    // 말 뒤에는 0.4초만 남기고 조용한 부분을 잘라요.
    const {buffer, pos, length} = this;
    const count = length - Math.max(0, this.silent - Math.floor(this.rate * 0.4));
    const output = new Float32Array(count);
    const start = (pos - length + buffer.length) % buffer.length;
    const first = Math.min(count,buffer.length-start);
    output.set(buffer.subarray(start,start+first));
    if (first < count) output.set(buffer.subarray(0,count-first),first);
    return output;
  }
}
