import * as Phaser from 'phaser';
import cfg from '../data/callout.json';
import { LOGICAL_WIDTH } from '../config/display';
import type { Box } from '../core/hudLayout';
import { uiText } from './text';
import portraits from '../data/portraits.json';
import { manifest } from '../assets/manifest';

// 인물 대사·아이템 알림: 화면 가장자리에 짧고 굵게. 수치는 data/callout.json
//  - 대사(왼쪽 위): 말한 사람 이름표 + 본문 타자, 옆에서 미끄러져 들어오며 띠가 번쩍, 무전 잡음 줄
//  - 아이템(오른쪽): 이름(크게) + 효과(작게), 오른쪽에서 튀어 들어오며 불꽃, 아래로 쌓였다 차례로 사라짐

export type Side = 'enemy' | 'ally' | 'npc' | 'hero';

/** 초상화 텍스처 키(파일이 없으면 null → 초상화 없이 글만) */
export function portraitKey(scene: Phaser.Scene, id: string | undefined): string | null {
  if (!id) return null;
  const spec = manifest.image('portraits', id, portraits.size, portraits.size);
  return spec.path && scene.textures.exists(spec.key) ? spec.key : null;
}
const hex = (s: string): number => Phaser.Display.Color.HexStringToColor(s).color;
const DEPTH = 1076;

function sparkTexture(scene: Phaser.Scene): string {
  const key = 'callout_spark';
  if (!scene.textures.exists(key)) {
    const c = scene.textures.createCanvas(key, 4, 4);
    if (c) {
      c.context.fillStyle = '#ffffff';
      c.context.fillRect(1, 0, 2, 4);
      c.context.fillRect(0, 1, 4, 2);
      c.refresh();
    }
  }
  return key;
}

/** 대사 한 줄씩(대기열). 보스·본부 무전·NPC */
export class DialogueLane {
  private queue: { speaker: string; text: string; side: Side; portrait?: string }[] = [];
  private box: Phaser.GameObjects.Container | null = null;
  private minY = 0;
  private size = { w: 0, h: 0 };

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly sfx: (cue: string) => void = () => undefined,
  ) {}

  /** 대사 상자를 이 높이 아래로(사연 퀘스트 목표 판이 위에 있을 때). 0이면 원래 자리 */
  set top(y: number) {
    if (y === this.minY) return;
    this.minY = y;
    const box = this.box;
    if (box) this.scene.tweens.add({ targets: box, y: this.y, duration: 160, ease: 'Quad.Out' });
  }

  private get y(): number {
    return Math.max(cfg.dialogue.y, this.minY);
  }

  /** 지금 떠 있는 상자가 덮는 자리(없으면 null): 화면 밖 화살표가 비켜 감 */
  get bounds(): Box | null {
    return this.box ? { l: 0, t: 0, r: cfg.dialogue.x + this.size.w, b: this.y + this.size.h } : null;
  }

  /** now = 지금 것을 끊고 바로(쓰러질 때 대사 등) */
  say(speaker: string, text: string, side: Side, now = false, portrait?: string): void {
    if (now) {
      this.queue = [];
      this.close();
    }
    this.queue.push({ speaker, text, side, portrait });
    while (this.queue.length > cfg.dialogue.max) this.queue.shift();
    if (!this.box) this.next();
  }

  get busy(): boolean {
    return this.box !== null;
  }

  /** 결과 판이 열릴 때: 대기열을 비우고 지금 것도 닫음 */
  clear(): void {
    this.queue = [];
    this.close();
  }

  private close(): void {
    const box = this.box;
    this.box = null;
    if (!box) return;
    this.scene.tweens.killTweensOf(box);
    this.scene.tweens.add({ targets: box, alpha: 0, y: box.y - 8, duration: 180, onComplete: () => box.destroy() });
  }

  private next(): void {
    const d = this.queue.shift();
    if (!d) return;
    const s = this.scene;
    const C = cfg.dialogue;
    const color = hex(cfg.colors[d.side]);
    // 본문 크기는 다 찍힌 글로 잼(상자가 타자 중에 늘어나지 않게), 짧은 말은 상자도 짧게(전장을 덜 가림)
    const face = portraitKey(s, d.portrait);
    const P = portraits.size;
    // 초상화가 있으면 왼쪽에 액자, 글은 그 오른쪽부터
    const ox = face ? P + 12 : 0;
    const body = s.add.text(14 + ox, 26, d.text, { ...uiText(14, '#f6efe0'), stroke: '#050403', strokeThickness: 3, wordWrap: { width: C.width - 26 - ox }, lineSpacing: 3 }).setOrigin(0, 0);
    const probe = s.add.text(0, 0, d.speaker, uiText(12));
    const W = Math.round(Math.min(C.width, Math.max(body.width, probe.width + 10) + 30 + ox));
    probe.destroy();
    const h = Math.round(Math.max(body.height + 34, face ? P + 12 : 0));
    this.size = { w: W, h };
    body.setText('');
    const g = s.add.graphics();
    g.fillStyle(0x080604, 0.8).fillRect(0, 0, W, h);
    g.lineStyle(1, 0x6a5a40, 0.9).strokeRect(0, 0, W, h);
    const bar = s.add.rectangle(0, 0, 4, h, 0xffffff).setOrigin(0);
    // 이름표: 띠 색 바탕에 어두운 글자(멀리서도 누가 말하는지)
    const who = s.add.text(10 + ox, 6, d.speaker, { ...uiText(12, '#140c06') }).setOrigin(0, 0);
    const tag = s.add.rectangle(6 + ox, 4, who.width + 10, 18, color).setOrigin(0);
    // 무전 잡음 줄: 위에서 아래로 한 번 훑음
    const scan = s.add.rectangle(0, 0, W, 2, color, 0.6).setOrigin(0).setBlendMode(Phaser.BlendModes.ADD);
    const parts: Phaser.GameObjects.GameObject[] = [g, bar, tag, who, body];
    let pic: Phaser.GameObjects.Image | null = null;
    if (face) {
      // 액자: 어두운 바탕 + 말하는 쪽 색 테두리
      const fx = 8;
      const fy = Math.round((h - P) / 2);
      const frame = s.add.graphics();
      frame.fillStyle(0x1a140c, 1).fillRect(fx - 2, fy - 2, P + 4, P + 4);
      frame.lineStyle(2, color, 1).strokeRect(fx - 2, fy - 2, P + 4, P + 4);
      pic = s.add.image(fx + P / 2, fy + P, face).setOrigin(0.5, 1).setDisplaySize(P, P);
      parts.push(frame, pic);
      s.tweens.add({ targets: pic, scaleX: { from: pic.scaleX * 1.25, to: pic.scaleX }, scaleY: { from: pic.scaleY * 1.25, to: pic.scaleY }, duration: 200, ease: 'Back.Out' });
    }
    parts.push(scan);
    const box = s.add.container(C.x - 40, this.y, parts).setDepth(DEPTH).setAlpha(0);
    this.box = box;
    s.tweens.add({ targets: box, x: C.x, alpha: 1, duration: 160, ease: 'Back.Out' });
    // 띠: 하얗게 번쩍 → 제 색
    s.time.delayedCall(140, () => bar.active && bar.setFillStyle(color));
    s.tweens.add({ targets: scan, y: h - 2, alpha: 0, duration: 320, ease: 'Sine.In' });
    s.tweens.add({ targets: tag, scaleX: { from: 0.2, to: 1 }, duration: 160, ease: 'Back.Out' });
    this.sfx(d.side === 'enemy' ? 'debuff' : 'select');
    const chars = [...d.text];
    let n = 0;
    const timer = s.time.addEvent({
      delay: C.typeMs,
      repeat: Math.max(0, chars.length - 1),
      callback: () => {
        if (this.box !== box) return timer.remove();
        n++;
        body.setText(chars.slice(0, n).join(''));
        // 말하는 동안 초상화가 살짝 들썩(입 대신)
        if (pic) pic.y = Math.round((h - P) / 2) + P - (n % 4 < 2 ? 1 : 0);
      },
    });
    s.time.delayedCall(chars.length * C.typeMs + C.holdMs + chars.length * C.perCharMs, () => {
      if (this.box !== box) return;
      this.close();
      s.time.delayedCall(160, () => this.next());
    });
  }

  destroy(): void {
    this.queue = [];
    this.box?.destroy();
    this.box = null;
  }
}

/** 아이템·보상 알림(오른쪽에 쌓임) */
export class ItemLane {
  private items: Phaser.GameObjects.Container[] = [];
  private readonly sparks: Phaser.GameObjects.Particles.ParticleEmitter;

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly sfx: (cue: string) => void = () => undefined,
  ) {
    this.sparks = scene.add
      .particles(0, 0, sparkTexture(scene), {
        speed: { min: 60, max: 170 },
        angle: { min: 120, max: 240 },
        lifespan: { min: 260, max: 520 },
        scale: { start: 1.2, end: 0 },
        alpha: { start: 1, end: 0 },
        blendMode: 'ADD',
        emitting: false,
      })
      .setDepth(DEPTH + 1);
  }

  /** title = 이름(크게), desc = 효과(작게). color 없으면 금색 */
  show(title: string, desc: string, color: string = cfg.colors.item): void {
    const s = this.scene;
    const C = cfg.item;
    const c = hex(color);
    const W = C.width;
    const name = s.add.text(12, 6, title, { ...uiText(15, color), stroke: '#050403', strokeThickness: 3 }).setOrigin(0, 0);
    const sub = desc ? s.add.text(12, 6 + name.height + 1, desc, { ...uiText(12, '#f2ead8'), stroke: '#050403', strokeThickness: 3, wordWrap: { width: W - 22 } }).setOrigin(0, 0) : null;
    const h = Math.round(6 + name.height + (sub ? sub.height + 3 : 0) + 6);
    const g = s.add.graphics();
    g.fillStyle(0x080604, 0.78).fillRect(0, 0, W, h);
    g.fillStyle(c, 1).fillRect(W - 4, 0, 4, h);
    g.lineStyle(1, c, 0.55).strokeRect(0, 0, W, h);
    // 반짝 지나가는 빛(왼쪽 → 오른쪽)
    const sheen = s.add.rectangle(-30, 0, 24, h, 0xffffff, 0.18).setOrigin(0).setBlendMode(Phaser.BlendModes.ADD);
    const x = LOGICAL_WIDTH - C.right - W;
    const parts = [g, sheen, name, ...(sub ? [sub] : [])];
    const box = s.add.container(LOGICAL_WIDTH + 10, C.top, parts).setDepth(DEPTH).setSize(W, h);
    this.items.unshift(box);
    while (this.items.length > C.max) this.drop(this.items[this.items.length - 1] as Phaser.GameObjects.Container);
    this.layout();
    s.tweens.add({ targets: box, x, duration: 220, ease: 'Back.Out' });
    s.tweens.add({ targets: sheen, x: W + 10, delay: 180, duration: 360, ease: 'Sine.InOut' });
    s.time.delayedCall(200, () => {
      if (!box.active) return;
      this.sparks.setParticleTint(c);
      this.sparks.explode(14, x + 2, box.y + h / 2);
    });
    this.sfx('pickup');
    s.time.delayedCall(C.holdMs + Math.max(0, title.length + desc.length - 16) * 40, () => this.drop(box));
  }

  private layout(): void {
    let y = cfg.item.top;
    for (const b of this.items) {
      this.scene.tweens.add({ targets: b, y, duration: 140, ease: 'Quad.Out' });
      y += (b.height || 34) + cfg.item.gap;
    }
  }

  private drop(box: Phaser.GameObjects.Container): void {
    const i = this.items.indexOf(box);
    if (i < 0) return;
    this.items.splice(i, 1);
    this.scene.tweens.add({ targets: box, x: LOGICAL_WIDTH + 10, alpha: 0, duration: 200, ease: 'Cubic.In', onComplete: () => box.destroy() });
    this.layout();
  }

  destroy(): void {
    for (const b of this.items) b.destroy();
    this.items = [];
    this.sparks.destroy();
  }
}

