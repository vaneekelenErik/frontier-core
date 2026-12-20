/**
 * Isolated cosmetic PRNG for VFX, particle jitter, camera shake, and audio pitch.
 * NEVER shared with simulation simRng.
 */
export class FxRng {
  private state: number;

  constructor(seed = 0x517cc1b7) {
    this.state = seed >>> 0;
  }

  next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  range(min: number, max: number): number {
    return min + (max - min) * this.next();
  }
}
