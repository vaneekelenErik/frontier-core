import { FxRng } from "./fxRng.js";

/**
 * Lightweight ZzFX-style procedural WebAudio synthesizer.
 * Uses isolated FxRng for +-8% pitch variance so simRng is never touched.
 */
export class ProceduralAudio {
  private ctx: AudioContext | null = null;
  private muted = false;
  private readonly fxRng = new FxRng(0xbeef1337);

  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === "suspended") {
        void this.ctx.resume().catch(() => {});
      }
      return;
    }
    try {
      const AudioCtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (AudioCtor) {
        this.ctx = new AudioCtor();
      }
    } catch {
      this.ctx = null;
    }
  }

  isMuted(): boolean {
    return this.muted;
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    return this.muted;
  }

  private tone(
    freq: number,
    duration: number,
    type: OscillatorType,
    gainLevel: number,
    slideTo?: number
  ): void {
    if (this.muted || !this.ctx || this.ctx.state !== "running") return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    const jitter = 1 + this.fxRng.range(-0.08, 0.08);
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(40, freq * jitter), now);
    if (slideTo !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(
        Math.max(40, slideTo * jitter),
        now + duration
      );
    }
    gain.gain.setValueAtTime(gainLevel, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.01);
  }

  playPlace(): void {
    this.tone(240, 0.09, "triangle", 0.08, 420);
  }

  playReject(): void {
    this.tone(150, 0.14, "sawtooth", 0.06, 95);
  }

  playFuse(): void {
    this.tone(260, 0.24, "sawtooth", 0.07, 720);
    this.tone(520, 0.28, "triangle", 0.06, 880);
  }

  playShot(): void {
    this.tone(520, 0.05, "square", 0.02, 220);
  }

  playSplash(): void {
    this.tone(110, 0.16, "triangle", 0.06, 48);
  }

  playBeam(): void {
    this.tone(860, 0.12, "sawtooth", 0.04, 340);
  }

  playKill(): void {
    this.tone(190, 0.07, "square", 0.03, 95);
  }

  playWaveStart(): void {
    this.tone(180, 0.22, "triangle", 0.08, 360);
  }

  playWaveClear(): void {
    this.tone(330, 0.16, "triangle", 0.07, 520);
    this.tone(440, 0.26, "sine", 0.07, 660);
  }

  playBrownout(): void {
    this.tone(210, 0.25, "sawtooth", 0.07, 70);
  }
}
