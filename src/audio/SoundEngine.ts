export class SoundEngine {
  private ctx: AudioContext | null = null;
  public muted = false;
  private lastChop = 0;
  private lastMine = 0;
  private lastSword = 0;

  public unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return;
    }
    try {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AC) this.ctx = new AC();
    } catch {
      this.ctx = null;
    }
  }

  public toggleMute(): boolean {
    this.muted = !this.muted;
    return this.muted;
  }

  private tone(
    freq: number,
    endFreq: number,
    duration: number,
    gainVal: number,
    type: OscillatorType = 'triangle',
    delay = 0
  ): void {
    if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq !== freq) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + duration);
    }
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(gainVal, now + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(g);
    g.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  public playClick(): void {
    this.tone(540, 680, 0.05, 0.04, 'sine');
  }

  public playChop(): void {
    const now = performance.now();
    if (now - this.lastChop < 240) return;
    this.lastChop = now;
    this.tone(185, 78, 0.08, 0.035, 'triangle');
  }

  public playMine(): void {
    const now = performance.now();
    if (now - this.lastMine < 280) return;
    this.lastMine = now;
    this.tone(1320, 880, 0.09, 0.022, 'sine');
  }

  public playArrow(): void {
    this.tone(420, 180, 0.08, 0.025, 'triangle');
  }

  public playSword(): void {
    const now = performance.now();
    if (now - this.lastSword < 220) return;
    this.lastSword = now;
    this.tone(860, 320, 0.11, 0.028, 'sawtooth');
  }

  public playBuildComplete(): void {
    this.tone(392, 392, 0.22, 0.05, 'triangle', 0);
    this.tone(493.88, 493.88, 0.24, 0.05, 'triangle', 0.09);
    this.tone(587.33, 587.33, 0.35, 0.055, 'triangle', 0.18);
  }

  public playBirth(): void {
    this.tone(523.25, 523.25, 0.18, 0.04, 'sine', 0);
    this.tone(659.25, 659.25, 0.28, 0.04, 'sine', 0.1);
  }

  public playRaidHorn(): void {
    this.tone(130, 138, 0.75, 0.065, 'sawtooth', 0);
    this.tone(195, 195, 0.7, 0.05, 'triangle', 0.08);
  }

  public playEpochFanfare(): void {
    const notes = [261.63, 329.63, 392.0, 523.25, 659.25];
    notes.forEach((f, i) => {
      this.tone(f, f, 0.85, 0.055, 'triangle', i * 0.1);
    });
  }
}
