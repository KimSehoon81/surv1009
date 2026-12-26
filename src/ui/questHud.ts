// 사연 퀘스트의 화면 고정 표시: 왼쪽 위 목표 판(이름·남은 시간·할 일·위험·체온), 수락 제목과 완수 뒤 이야기 한 줄(아래 띠),
// 혹한이면 화면 가장자리 성에, 설원이면 눈발. 전장을 가리지 않게 가장자리와 손패 바로 위만 씀. 자리·시간은 data/hud.json quest
import * as Phaser from 'phaser';
import hudData from '../data/hud.json';
import { LOGICAL_HEIGHT, LOGICAL_WIDTH } from '../config/display';
import { createRng } from '../core/rng';
import { manifest } from '../assets/manifest';
import { t } from '../i18n';
import type { QuestView } from '../systems/quests';
import type { Box } from '../core/hudLayout';
import { recolor, uiText } from './text';

const C = hudData.quest;
const AMBER = 0xffae42;
const RED = 0xff5040;
const mmss = (sec: number): string => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;

export class QuestHud {
  /** 목표 판의 아래 끝(없으면 0): 대사 상자·화살표가 비켜 감 */
  bottom = 0;
  readonly right = C.x + C.w;

  private readonly root: Phaser.GameObjects.Container;
  private readonly gfx: Phaser.GameObjects.Graphics;
  private readonly name: Phaser.GameObjects.Text;
  private readonly time: Phaser.GameObjects.Text;
  private readonly text: Phaser.GameObjects.Text;
  private readonly risk: Phaser.GameObjects.Text;
  private readonly warmth: Phaser.GameObjects.Text;
  private readonly frost: Phaser.GameObjects.Image;
  private readonly snow: Phaser.GameObjects.Graphics;
  private band: Phaser.GameObjects.Container | null = null;
  /** 아래 띠가 덮는 자리(없으면 null): 화살표가 비켜 감 */
  bandBox: Box | null = null;
  private shown = '';
  private step = '';

  constructor(private readonly scene: Phaser.Scene) {
    this.snow = scene.add.graphics().setDepth(-3);
    this.frost = scene.add.image(0, 0, frostTexture(scene)).setOrigin(0).setDisplaySize(LOGICAL_WIDTH, LOGICAL_HEIGHT).setDepth(-3).setVisible(false);
    this.gfx = scene.add.graphics();
    const add = (size: number, color: string, stroke = 3) => scene.add.text(0, 0, '', { ...uiText(size, color), stroke: '#0a0604', strokeThickness: stroke });
    this.name = add(13, '#ffae42');
    this.time = add(18, '#ffffff', 4).setOrigin(1, 0);
    this.text = add(13, '#ffffff').setWordWrapWidth(C.w - 24).setLineSpacing(2);
    this.risk = add(11, '#ff9a80');
    this.warmth = add(11, '#9fd8ff');
    this.root = scene.add.container(C.x, C.y, [this.gfx, this.name, this.time, this.text, this.risk, this.warmth]).setVisible(false);
  }

  update(v: QuestView | null, time: number, scroll: { x: number; y: number }): void {
    this.drawCold(v, time);
    this.drawSnow(v !== null && v.snow, time, scroll);
    if (!v) {
      if (this.root.visible) this.root.setVisible(false);
      this.bottom = 0;
      this.shown = '';
      return;
    }
    if (this.shown !== v.id) {
      // 처음: 왼쪽에서 미끄러져 들어옴
      this.shown = v.id;
      this.step = v.text;
      this.scene.tweens.killTweensOf(this.root);
      this.root.setVisible(true).setAlpha(0).setX(C.x - 60);
      this.scene.tweens.add({ targets: this.root, x: C.x, alpha: 1, duration: 260, ease: 'Back.Out' });
    }
    if (this.step !== v.text) {
      // 할 일이 바뀜: 글이 한 번 튐
      this.step = v.text;
      this.scene.tweens.killTweensOf(this.text);
      this.text.setAlpha(0.2).setX(26);
      this.scene.tweens.add({ targets: this.text, alpha: 1, x: 12, duration: 260, ease: 'Cubic.Out' });
    } else if (!this.scene.tweens.isTweening(this.text)) this.text.setX(12);
    const left = Math.max(0, Math.ceil(v.leftSec));
    const hurry = v.leftSec <= 10;
    const beat = hurry ? Math.max(0, 1 - (v.leftSec % 1 === 0 ? 0 : 1 - (v.leftSec % 1)) * 4) : 0;
    this.name.setPosition(12, 6).setText(v.name);
    recolor(this.time, hurry ? '#ff6050' : '#ffffff').setPosition(C.w - 8, 3).setText(mmss(left)).setScale(1 + 0.22 * beat);
    this.text.setY(26).setText(v.text);
    let y = 26 + this.text.height + 4;
    const g = this.gfx.clear();
    this.risk.setPosition(12, y).setText(v.hazards.length > 0 ? t('hud.quest.danger', { list: v.hazards.map((h) => t(`hud.quest.hazard.${h}`)).join(' · ') }) : '');
    const count = v.count;
    if (v.hazards.length > 0 || count) y += 16;
    if (v.cold) y += 15;
    const h = Math.round(y + 7);
    g.fillStyle(0x0a0806, 0.78).fillRect(0, 0, C.w, h);
    g.lineStyle(1, 0x7a5a30, 0.9).strokeRect(0, 0, C.w, h);
    g.fillStyle(hurry && Math.floor(time / 250) % 2 === 0 ? RED : AMBER, 1).fillRect(0, 0, 4, h);
    // 채운 목표 수: 네모 칸
    if (count) {
      for (let i = 0; i < count.total; i++) {
        const bx = C.w - 12 - (count.total - i) * 13;
        g.fillStyle(0x2a2016, 1).fillRect(bx, this.risk.y + 1, 10, 10);
        if (i < count.done) g.fillStyle(0xffe14d, 1).fillRect(bx + 1, this.risk.y + 2, 8, 8);
        else g.lineStyle(1, AMBER, 1).strokeRect(bx + 0.5, this.risk.y + 1.5, 9, 9);
      }
    }
    // 체온
    this.warmth.setVisible(v.cold !== null);
    if (v.cold) {
      const cy = h - 21;
      const k = v.cold.ratio;
      const low = k < 0.3;
      recolor(this.warmth, v.cold.warm ? '#ffb860' : low ? '#ff8070' : '#9fd8ff').setPosition(12, cy - 2).setText(t('hud.quest.warmth'));
      const bx = Math.round(18 + this.warmth.width);
      const bw = C.w - 10 - bx;
      g.fillStyle(0x16222c, 1).fillRect(bx, cy + 2, bw, 8);
      if (!low || Math.floor(time / 160) % 2 === 0) g.fillStyle(v.cold.warm ? 0xffa040 : low ? 0xff6050 : 0x7fc8ff, 1).fillRect(bx, cy + 2, Math.round(bw * k), 8);
      g.fillStyle(0xffffff, 0.22).fillRect(bx, cy + 2, Math.round(bw * k), 2);
    }
    // 남은 시간 막대(판 아래 끝)
    g.fillStyle(0x2a1c10, 1).fillRect(4, h - 5, C.w - 4, 5);
    g.fillStyle(hurry ? RED : AMBER, 1).fillRect(4, h - 5, Math.round((C.w - 4) * Math.max(0, Math.min(1, v.leftSec / v.limitSec))), 5);
    this.bottom = C.y + h;
  }

  /** 수락한 순간: 사연 제목 + 제한 시간·보상 */
  accept(name: string, limitSec: number, points: number): void {
    this.show([this.line(name, 22, '#ffd08a', 5), this.line(t('hud.quest.accept', { sec: limitSec, n: points }), 13, '#ffffff', 3)], C.acceptMs);
  }

  /** 완수한 순간: 도장(사연 완수!) 위에 훈장이 떠올랐다가, 왼쪽 위 상태판으로 날아가 담김(성장 포인트를 받았다는 느낌) */
  medal(): void {
    const s = this.scene;
    const M = C.medal;
    const img = s.add.image(LOGICAL_WIDTH / 2, M.y + 40, manifest.sprite('q_sp').key).setDepth(1081).setScale(0.3).setAlpha(0);
    s.tweens.add({ targets: img, y: M.y, scale: 2, alpha: 1, duration: 360, ease: 'Back.Out' });
    s.tweens.add({ targets: img, x: M.toX, y: M.toY, scale: 0.6, delay: M.holdMs, duration: 420, ease: 'Cubic.In' });
    s.tweens.add({ targets: img, alpha: 0, delay: M.holdMs + 420, duration: 160, onComplete: () => img.destroy() });
  }

  /** 완수한 뒤: 실제로 있었던 이야기 한 줄(천천히 떠올랐다 사라짐) */
  story(text: string): void {
    this.show([this.line(text, 15, '#f6efe0', 4)], C.storyMs);
  }

  private line(msg: string, size: number, color: string, stroke: number): Phaser.GameObjects.Text {
    return this.scene.add
      .text(0, 0, msg, { ...uiText(size, color), stroke: '#0a0604', strokeThickness: stroke, align: 'center', lineSpacing: 4, wordWrap: { width: 760 } })
      .setOrigin(0.5);
  }

  /** 아래 띠: 가운데가 어둡고 양끝으로 옅어지는 판 위에 글. 이미 있으면 바꿔 띄움 */
  private show(lines: Phaser.GameObjects.Text[], ms: number): void {
    const s = this.scene;
    this.hideBand(120);
    const total = lines.reduce((n, l) => n + l.height, 0) + 4 * (lines.length - 1);
    const h = Math.round(total + 10);
    const g = s.add.graphics();
    const w = Math.max(360, ...lines.map((l) => l.width)) + 60;
    const n = 14;
    g.fillStyle(0x0a0604, 0.62).fillRect(-w / 2, -h / 2, w, h);
    for (let i = 0; i < n; i++) {
      const a = 0.62 * (1 - (i + 1) / (n + 1));
      g.fillStyle(0x0a0604, a).fillRect(w / 2 + i * 10, -h / 2, 10, h).fillRect(-w / 2 - (i + 1) * 10, -h / 2, 10, h);
      g.fillStyle(AMBER, a).fillRect(w / 2 + i * 10, -h / 2, 10, 1).fillRect(-w / 2 - (i + 1) * 10, -h / 2, 10, 1);
      g.fillStyle(AMBER, a).fillRect(w / 2 + i * 10, h / 2 - 1, 10, 1).fillRect(-w / 2 - (i + 1) * 10, h / 2 - 1, 10, 1);
    }
    g.fillStyle(AMBER, 0.8).fillRect(-w / 2, -h / 2, w, 1).fillRect(-w / 2, h / 2 - 1, w, 1);
    let y = -total / 2;
    for (const l of lines) {
      l.setY(Math.round(y + l.height / 2)).setAlpha(0);
      y += l.height + 4;
    }
    const band = s.add.container(LOGICAL_WIDTH / 2, C.bandY, [g, ...lines]).setDepth(-1);
    this.band = band;
    this.bandBox = { l: LOGICAL_WIDTH / 2 - w / 2, t: C.bandY - h / 2, r: LOGICAL_WIDTH / 2 + w / 2, b: LOGICAL_HEIGHT };
    g.setAlpha(0);
    s.tweens.add({ targets: g, alpha: 1, duration: 260 });
    lines.forEach((l, i) => {
      l.setX(-24);
      s.tweens.add({ targets: l, alpha: 1, x: 0, duration: 420, delay: 80 + i * 160, ease: 'Cubic.Out' });
    });
    s.time.delayedCall(ms, () => {
      if (this.band === band) this.hideBand(520);
    });
  }

  hideBand(ms = 0): void {
    const b = this.band;
    this.band = null;
    this.bandBox = null;
    if (!b || !b.active) return;
    for (const o of b.list) this.scene.tweens.killTweensOf(o);
    this.scene.tweens.add({ targets: b, alpha: 0, duration: ms, onComplete: () => b.destroy() });
  }

  /** 체온이 내려갈수록 화면 가장자리에 성에가 두꺼워짐 */
  private drawCold(v: QuestView | null, time: number): void {
    const cold = v?.cold;
    const k = cold ? Math.max(0, 1 - cold.ratio / C.frostFrom) : 0;
    if (k <= 0.01) {
      this.frost.setVisible(false);
      return;
    }
    this.frost.setVisible(true).setAlpha(Math.min(0.95, k * 0.95) * (0.9 + 0.1 * Math.sin(time / 260)));
  }

  /** 눈발: 카메라를 따라 흐르며 비스듬히(전장에 내리는 느낌), 결정적 무늬 */
  private drawSnow(on: boolean, time: number, scroll: { x: number; y: number }): void {
    const g = this.snow.clear();
    if (!on) return;
    const W = LOGICAL_WIDTH;
    const H = LOGICAL_HEIGHT;
    const sec = time / 1000;
    for (let i = 0; i < 70; i++) {
      const near = i % 3;
      const sp = 34 + near * 22 + ((i * 37) % 17);
      const par = 0.55 + near * 0.2;
      const x = (((i * 137.5 - sec * sp * 0.45 + Math.sin(sec + i) * 10 - scroll.x * par) % W) + W) % W;
      const y = (((i * 71.3 + sec * sp - scroll.y * par) % H) + H) % H;
      const r = near === 2 ? 3 : 2;
      g.fillStyle(0xffffff, 0.35 + near * 0.18).fillRect(Math.round(x), Math.round(y), r, r);
    }
  }

  destroy(): void {
    this.band?.destroy();
    this.band = null;
    this.root.destroy();
    this.frost.destroy();
    this.snow.destroy();
  }
}

/** 성에 그림(한 번만 만듦): 가장자리에서 안쪽으로 뻗는 얼음 가지 + 성긴 알갱이. 2배로 늘려 도트 결로 */
function frostTexture(scene: Phaser.Scene): string {
  const key = 'quest_frost';
  if (scene.textures.exists(key)) return key;
  const W = LOGICAL_WIDTH / 2;
  const H = LOGICAL_HEIGHT / 2;
  const c = scene.textures.createCanvas(key, W, H);
  if (!c) return '__DEFAULT';
  const ctx = c.context;
  const rng = createRng('frost');
  const deep = 40;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const e = Math.min(x, W - 1 - x, y, H - 1 - y) / deep;
      if (e >= 1) continue;
      const k = (1 - e) ** 2.2;
      if (rng.next() > k * 0.85) continue;
      ctx.fillStyle = rng.next() < 0.3 ? `rgba(255,255,255,${(0.35 + 0.5 * k).toFixed(2)})` : `rgba(170,215,245,${(0.2 + 0.45 * k).toFixed(2)})`;
      ctx.fillRect(x, y, 1, 1);
    }
  }
  const branch = (x: number, y: number, a: number, len: number, depth: number): void => {
    for (let i = 0; i < len; i++) {
      const k = 1 - i / len;
      ctx.fillStyle = `rgba(235,248,255,${(0.25 + 0.6 * k).toFixed(2)})`;
      ctx.fillRect(Math.round(x + Math.cos(a) * i), Math.round(y + Math.sin(a) * i), 1, 1);
      if (depth > 0 && i > 3 && i % 5 === 0) for (const s of [-1, 1]) branch(x + Math.cos(a) * i, y + Math.sin(a) * i, a + s * 1.05, (len - i) * 0.45, depth - 1);
    }
  };
  for (let i = 0; i < 74; i++) {
    const side = i % 4;
    const u = rng.next();
    const a = [Math.PI / 2, -Math.PI / 2, 0, Math.PI][side] ?? 0;
    const x = side < 2 ? u * W : side === 2 ? 0 : W - 1;
    const y = side < 2 ? (side === 0 ? 0 : H - 1) : u * H;
    branch(x, y, a + (rng.next() - 0.5) * 1.1, 10 + rng.next() * 24, 1);
  }
  c.refresh();
  return key;
}
