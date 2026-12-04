// 効果音はすべてWebAudioで合成(音声ファイル不要)。
import type { SoundKind } from './sim.ts';

export class Audio {
  ctx: AudioContext | null = null;
  master: GainNode | null = null;
  muted = false;
  private noiseBuf: AudioBuffer | null = null;
  private budget = 0; // 同時に鳴らし過ぎない
  private last = 0;

  /** ユーザー操作のあとに呼ぶ(ブラウザの自動再生制限のため) */
  unlock() {
    if (!this.ctx) {
      try {
        const C = (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext);
        this.ctx = new C();
        this.master = this.ctx.createGain();
        this.master.gain.value = this.muted ? 0 : 0.5;
        const comp = this.ctx.createDynamicsCompressor();
        this.master.connect(comp);
        comp.connect(this.ctx.destination);
        const len = this.ctx.sampleRate * 1.5;
        this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
        const d = this.noiseBuf.getChannelData(0);
        for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      } catch {
        this.ctx = null;
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
  }

  setMuted(m: boolean) {
    this.muted = m;
    if (this.master) this.master.gain.value = m ? 0 : 0.5;
  }

  /** フレームごとに呼ぶ。鳴らせる回数を回復させる */
  tick(now: number) {
    const dt = now - this.last;
    this.last = now;
    this.budget = Math.min(10, this.budget + dt * 60);
  }

  private noise(dur: number, freq: number, q: number, gain: number, type: BiquadFilterType = 'lowpass', sweepTo?: number) {
    const c = this.ctx;
    if (!c || !this.master || !this.noiseBuf) return;
    const src = c.createBufferSource();
    src.buffer = this.noiseBuf;
    src.playbackRate.value = 0.8 + Math.random() * 0.5;
    const f = c.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(freq, c.currentTime);
    if (sweepTo) f.frequency.exponentialRampToValueAtTime(sweepTo, c.currentTime + dur);
    f.Q.value = q;
    const g = c.createGain();
    g.gain.setValueAtTime(gain, c.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + dur);
    src.connect(f);
    f.connect(g);
    g.connect(this.master);
    src.start(c.currentTime, Math.random() * 0.5, dur + 0.05);
  }

  private tone(f0: number, f1: number, dur: number, gain: number, type: OscillatorType = 'sine') {
    const c = this.ctx;
    if (!c || !this.master) return;
    const o = c.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, c.currentTime);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), c.currentTime + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(gain, c.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + dur);
    o.connect(g);
    g.connect(this.master);
    o.start();
    o.stop(c.currentTime + dur + 0.05);
  }

  private can(cost = 1) {
    if (!this.ctx || this.muted || this.budget < cost) return false;
    this.budget -= cost;
    return true;
  }

  hit(kind: SoundKind, strength: number) {
    if (!this.can(1)) return;
    const v = Math.min(1, 0.15 + strength * 0.02);
    switch (kind) {
      case 'wood': this.noise(0.12, 900 + Math.random() * 500, 1, 0.5 * v); this.tone(150, 70, 0.08, 0.3 * v, 'triangle'); break;
      case 'hard': this.noise(0.14, 1500 + Math.random() * 800, 1.5, 0.5 * v); this.tone(110, 50, 0.1, 0.35 * v, 'square'); break;
      case 'metal': this.tone(420 + Math.random() * 200, 300, 0.25, 0.25 * v, 'square'); this.noise(0.08, 3000, 2, 0.3 * v, 'highpass'); break;
      case 'glass': this.noise(0.25, 5000 + Math.random() * 2000, 3, 0.45 * v, 'highpass'); this.tone(1800 + Math.random() * 800, 900, 0.12, 0.12 * v, 'sine'); break;
    }
  }

  swing() { if (this.can(0.5)) this.noise(0.18, 600, 1.5, 0.25, 'bandpass', 2500); }
  throw_() { if (this.can(0.5)) { this.noise(0.2, 400, 1, 0.3, 'bandpass', 1800); this.tone(200, 120, 0.1, 0.15, 'triangle'); } }
  rocket() { if (this.can(0.5)) { this.noise(0.5, 3000, 1, 0.35, 'lowpass', 400); this.tone(160, 60, 0.4, 0.15, 'sawtooth'); } }
  fuse() { if (this.can(0.5)) this.noise(0.4, 6000, 2, 0.12, 'highpass'); }

  boom(size: number) {
    if (!this.ctx || this.muted) return;
    const s = Math.min(1.6, 0.5 + size * 0.1);
    this.noise(0.5 + s * 0.6, 900 * s, 0.8, 0.9, 'lowpass', 60);
    this.tone(90 * s, 28, 0.5 + s * 0.4, 0.9, 'sine');
  }

  coin(n = 1) {
    if (!this.can(0.6)) return;
    const base = 880 + Math.min(n, 6) * 70;
    this.tone(base, base * 1.5, 0.09, 0.12, 'square');
  }

  buy() { if (this.ctx && !this.muted) { this.tone(520, 520, 0.08, 0.18, 'square'); setTimeout(() => this.tone(780, 780, 0.12, 0.18, 'square'), 70); } }
  deny() { if (this.ctx && !this.muted) this.tone(180, 120, 0.18, 0.2, 'sawtooth'); }
  clear() {
    if (!this.ctx || this.muted) return;
    [523, 659, 784, 1047].forEach((f, i) => setTimeout(() => this.tone(f, f, 0.2, 0.2, 'square'), i * 110));
  }
  click() { if (this.ctx && !this.muted) this.tone(600, 600, 0.04, 0.1, 'square'); }
}
