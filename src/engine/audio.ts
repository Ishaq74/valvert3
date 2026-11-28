import type { ComfortSettings, SceneId } from '../types/game';

class SoundEngine {
  private ctx: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private ambienceGain: GainNode | null = null;
  private ambienceFilter: BiquadFilterNode | null = null;
  private ambienceSource: AudioBufferSourceNode | null = null;
  private masterGain: GainNode | null = null;
  private currentScene: SceneId = 'exterior';
  private settings: ComfortSettings | null = null;
  private lastStepAt = 0;

  public unlock(): void {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.settings?.masterVolume ?? 0.75;
      this.masterGain.connect(this.ctx.destination);
      this.initAmbience();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  public applySettings(settings: ComfortSettings): void {
    this.settings = settings;
    if (!this.ctx || !this.masterGain || !this.ambienceGain) return;
    const now = this.ctx.currentTime;
    this.masterGain.gain.setTargetAtTime(settings.masterVolume, now, 0.08);
    const sceneScale = this.currentScene === 'exterior' ? 0.045 : 0.016;
    this.ambienceGain.gain.setTargetAtTime(settings.ambienceVolume * sceneScale, now, 0.25);
  }

  public setScene(scene: SceneId): void {
    this.currentScene = scene;
    if (!this.ctx || !this.ambienceFilter || !this.ambienceGain) return;
    const now = this.ctx.currentTime;
    if (scene === 'exterior') {
      this.ambienceFilter.frequency.setTargetAtTime(460, now, 0.4);
      this.ambienceGain.gain.setTargetAtTime((this.settings?.ambienceVolume ?? 0.65) * 0.045, now, 0.4);
    } else {
      this.ambienceFilter.frequency.setTargetAtTime(190, now, 0.4);
      this.ambienceGain.gain.setTargetAtTime((this.settings?.ambienceVolume ?? 0.65) * 0.016, now, 0.4);
    }
  }

  private initAmbience(): void {
    if (!this.ctx || !this.masterGain) return;
    const sampleRate = this.ctx.sampleRate;
    const length = sampleRate * 3;
    const buffer = this.ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);
    let lastOut = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      lastOut = (lastOut + 0.03 * white) / 1.03;
      data[i] = lastOut * 2.2;
    }
    this.noiseBuffer = buffer;

    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = this.currentScene === 'exterior' ? 460 : 190;

    const gain = this.ctx.createGain();
    gain.gain.value = (this.settings?.ambienceVolume ?? 0.65) * 0.045;

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    src.start();

    this.ambienceSource = src;
    this.ambienceFilter = filter;
    this.ambienceGain = gain;
  }

  public playRingBeep(): void {
    if (!this.ctx || !this.masterGain) return;
    const vol = (this.settings?.phoneVolume ?? 0.85) * 0.06;
    if (vol <= 0.001) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc2.type = 'sine';
    osc.frequency.setValueAtTime(784, now);
    osc2.frequency.setValueAtTime(987.77, now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(vol, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);
    osc.connect(gain);
    osc2.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc2.start(now);
    osc.stop(now + 0.19);
    osc2.stop(now + 0.19);
  }

  public playSmsChime(): void {
    if (!this.ctx || !this.masterGain) return;
    const vol = (this.settings?.phoneVolume ?? 0.85) * 0.055;
    if (vol <= 0.001) return;
    const now = this.ctx.currentTime;
    const freqs = [659.25, 880];
    freqs.forEach((f, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const t = now + idx * 0.09;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, t);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(vol, t + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.24);
    });
  }

  public playDoorSound(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(145, now);
    osc.frequency.exponentialRampToValueAtTime(62, now + 0.16);
    g.gain.setValueAtTime(0.08, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.2);
  }

  public playFootstep(running: boolean, interior: boolean): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const nowMs = performance.now();
    const interval = running ? 310 : 490;
    if (nowMs - this.lastStepAt < interval) return;
    this.lastStepAt = nowMs;

    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = interior ? 340 : 620 + Math.random() * 140;
    filter.Q.value = interior ? 1.4 : 0.9;

    const g = this.ctx.createGain();
    const amp = (this.settings?.ambienceVolume ?? 0.65) * (running ? 0.045 : 0.025);
    g.gain.setValueAtTime(Math.max(0.0001, amp), now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.09);

    src.connect(filter);
    filter.connect(g);
    g.connect(this.masterGain);
    src.start(now, Math.random() * 1.5, 0.1);
  }

  public dispose(): void {
    try {
      this.ambienceSource?.stop();
      void this.ctx?.close();
    } catch {
      // ignore close errors
    }
    this.ctx = null;
  }
}

export const soundEngine = new SoundEngine();
