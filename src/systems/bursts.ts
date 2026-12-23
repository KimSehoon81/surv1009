import * as Phaser from 'phaser';
import cfg from '../data/bursts.json';
import { manifest } from '../assets/manifest';
import { createRng } from '../core/rng';

// 한 장짜리 폭발 그림을 큰 순간에만 덧입힘(data/bursts.json). 시간은 전투 시계 배율을 따름
type Preset = (typeof cfg.presets)[keyof typeof cfg.presets];
export type BurstPreset = keyof typeof cfg.presets;

interface Live {
  img: Phaser.GameObjects.Image;
  age: number;
  ms: number;
  s0: number;
  s1: number;
  y0: number;
  rise: number;
  a0: number;
}

export const burstKey = (n: number): string => manifest.image('fx_burst', `burst_${n}`, 64, 64).key;

const ADD = new Set<number>(cfg.add);
const UNDER = new Set<number>(cfg.under);

export class Bursts {
  private readonly live: Live[] = [];
  // 연출 전용 난수(전투 규칙 난수와 분리 — 시뮬 결과가 바뀌지 않게). 판 시드를 섞어 판마다 다른 그림 순서
  private readonly rng: ReturnType<typeof createRng>;

  /** depth=덧입히는 층(폭발 위), underDepth=연기 그림을 까는 층(폭발 아래) */
  constructor(
    private readonly scene: Phaser.Scene,
    private readonly depth: number,
    private readonly underDepth = depth,
    seed = 'bursts',
  ) {
    this.rng = createRng(seed);
  }

  play(name: BurstPreset, x: number, y: number, scaleMul = 1): void {
    const p = cfg.presets[name] as Preset | undefined;
    if (!p || this.rng.next() >= p.chance) return;
    if (this.live.length >= cfg.cap) this.kill(0);
    const n = p.set[Math.floor(this.rng.next() * p.set.length)] ?? p.set[0] ?? 1;
    const key = burstKey(n);
    if (!this.scene.textures.exists(key)) return;
    const [lo = 0.5, hi = lo] = p.scale;
    const s0 = (lo + this.rng.next() * (hi - lo)) * scaleMul;
    const img = this.scene.add.image(x, y, key).setDepth(UNDER.has(n) ? this.underDepth : this.depth).setScale(s0).setAlpha(p.alpha);
    // 섬광·불꽃·충격 고리는 빛처럼 더해 그림(어두운 외곽선이 사라져 스티커처럼 뜨지 않음)
    if (ADD.has(n)) img.setBlendMode(Phaser.BlendModes.ADD);
    img.setFlipX(this.rng.next() < 0.5).setAngle((this.rng.next() - 0.5) * 16);
    this.live.push({ img, age: 0, ms: p.ms, s0, s1: s0 * p.grow, y0: y, rise: p.rise, a0: p.alpha });
  }

  /** dtMs = 배율 적용된 전투 시간 */
  update(dtMs: number): void {
    for (let i = this.live.length - 1; i >= 0; i--) {
      const l = this.live[i];
      if (!l) continue;
      l.age += dtMs;
      const k = Math.min(1, l.age / l.ms);
      // 빨리 피어나고(ease-out) 천천히 사라짐
      const e = 1 - (1 - k) * (1 - k);
      l.img.setScale(l.s0 + (l.s1 - l.s0) * e);
      l.img.y = l.y0 - l.rise * e;
      l.img.setAlpha(l.a0 * (k < 0.35 ? 1 : 1 - (k - 0.35) / 0.65));
      if (k >= 1) this.kill(i);
    }
  }

  private kill(i: number): void {
    const [l] = this.live.splice(i, 1);
    l?.img.destroy();
  }

  destroy(): void {
    while (this.live.length > 0) this.kill(0);
  }
}
