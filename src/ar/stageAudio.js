/**
 * Lightweight Web Audio API Samba / Dance Rhythm Synthesizer.
 * Zero external audio dependencies; unlocks cleanly on mobile tap.
 */
export class StageAudio {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.playing = false;
    this.tempoMultiplier = 1.0;
    this.baseBpm = 112;
    this.stepIndex = 0;
    this.timerId = null;
    this.lastBeatTime = 0;
    this.noiseBuffer = null;
  }

  _ensureContext() {
    if (this.ctx) return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    this.ctx = new AudioCtx();
    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = 0.28;
    this.masterGain.connect(this.ctx.destination);

    // Precompute short white-noise buffer for shakers/claps
    const len = this.ctx.sampleRate * 0.15;
    this.noiseBuffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = this.noiseBuffer.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
  }

  async toggle() {
    if (this.playing) {
      this.stop();
      return false;
    }
    await this.start();
    return this.playing;
  }

  async start() {
    this._ensureContext();
    if (!this.ctx) return;
    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }
    this.playing = true;
    this.stepIndex = 0;
    this._scheduleLoop();
  }

  stop() {
    this.playing = false;
    if (this.timerId) {
      clearTimeout(this.timerId);
      this.timerId = null;
    }
  }

  setTempoMultiplier(mult) {
    this.tempoMultiplier = Math.max(0.4, Math.min(2.0, mult));
  }

  getBeatPulse() {
    if (!this.playing) return 0;
    const elapsed = (performance.now() - this.lastBeatTime) / 1000;
    return Math.max(0, Math.exp(-elapsed * 8.5));
  }

  _scheduleLoop() {
    if (!this.playing || !this.ctx) return;
    const stepMs = (60000 / (this.baseBpm * this.tempoMultiplier)) / 4; // 16th note
    this._playStep(this.stepIndex % 16);
    this.stepIndex++;
    this.timerId = setTimeout(() => this._scheduleLoop(), stepMs);
  }

  _playStep(step) {
    const t = this.ctx.currentTime;

    // Warm dance kick on steps 0, 3, 4, 8, 11, 12 (Samba groove feel)
    if (step === 0 || step === 4 || step === 8 || step === 12) {
      this._kick(t, 0.9);
      this.lastBeatTime = performance.now();
    } else if (step === 3 || step === 11) {
      this._kick(t, 0.48);
    }

    // Crisp offbeat shaker every 2 steps
    if (step % 2 === 1) {
      this._shaker(t, step % 4 === 3 ? 0.16 : 0.1);
    }

    // Bright rim/clap accent on 4 and 12
    if (step === 4 || step === 12) {
      this._clap(t);
    }

    // Warm upbeat synth bass / pluck chord progression (C major / A minor feel)
    const bassPattern = {
      0: 130.81, // C3
      3: 164.81, // E3
      6: 196.0, // G3
      8: 110.0, // A2
      11: 146.83, // D3
      14: 196.0, // G3
    };
    if (bassPattern[step]) {
      this._bass(t, bassPattern[step]);
    }

    const chordPattern = {
      0: [523.25, 659.25, 783.99],
      6: [493.88, 587.33, 783.99],
      8: [440.0, 523.25, 659.25],
      14: [392.0, 493.88, 587.33],
    };
    if (chordPattern[step]) {
      this._chord(t, chordPattern[step]);
    }
  }

  _kick(t, amp) {
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(135, t);
    osc.frequency.exponentialRampToValueAtTime(42, t + 0.11);
    gain.gain.setValueAtTime(amp, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
    osc.connect(gain).connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 0.19);
  }

  _shaker(t, amp) {
    if (!this.noiseBuffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.value = 6500;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(amp, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.045);
    src.connect(filter).connect(gain).connect(this.masterGain);
    src.start(t);
    src.stop(t + 0.05);
  }

  _clap(t) {
    if (!this.noiseBuffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 1800;
    filter.Q.value = 1.4;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.22, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
    src.connect(filter).connect(gain).connect(this.masterGain);
    src.start(t);
    src.stop(t + 0.1);
  }

  _bass(t, freq) {
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, t);
    filter.type = 'lowpass';
    filter.frequency.value = 520;
    gain.gain.setValueAtTime(0.32, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
    osc.connect(filter).connect(gain).connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 0.21);
  }

  _chord(t, freqs) {
    for (const freq of freqs) {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.055, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
      osc.connect(gain).connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.25);
    }
  }
}
