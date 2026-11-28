import * as Phaser from 'phaser';
import endingData from '../data/ending.json';
import { LOGICAL_HEIGHT, LOGICAL_WIDTH } from '../config/display';
import { InputMap } from '../systems/input';
import { uiText } from '../ui/text';
import { UI } from '../ui/widgets';
import { SceneKey } from './keys';
import { t } from '../i18n';
import { hintVars } from '../ui/buttons';
import { playFrontMusic } from '../systems/frontAudio';

const W = LOGICAL_WIDTH;
const H = LOGICAL_HEIGHT;

/**
 * 엔딩(D38, 2026-11-28 다시 씀): 압록강의 겨울 — 어두운 밤하늘에 눈이 내리고, 서사시가 한 단락씩 화면 가운데 나타났다 사라진다.
 * 엔딩 곡(찬가)이 흐르고, 마지막에 제목 → 참전국 → 헌사 → 뉴게임+ 안내. 확인 버튼이면 다음 단락을 바로, 끝나면 메뉴로
 */
export class EndingScene extends Phaser.Scene {
  private controls!: InputMap;
  private idx = 0;
  private current: Phaser.GameObjects.Text | null = null;
  private nextAt = 0;
  private phase: 'lines' | 'credits' | 'done' = 'lines';
  private snow: { x: number; y: number; v: number; s: number; drift: number }[] = [];
  private snowGfx!: Phaser.GameObjects.Graphics;

  constructor() {
    super(SceneKey.Ending);
  }

  create(): void {
    this.controls = new InputMap(this);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => this.controls.destroy());
    this.idx = 0;
    this.current = null;
    this.phase = 'lines';
    this.drawBackdrop();
    this.snowGfx = this.add.graphics().setDepth(2);
    this.snow = Array.from({ length: 90 }, () => ({ x: Math.random() * W, y: Math.random() * H, v: 10 + Math.random() * 22, s: Math.random() < 0.3 ? 3 : 2, drift: Math.random() * Math.PI * 2 }));
    this.add.text(W / 2, H - 16, t('ending.help', hintVars()), uiText(11, UI.dim)).setOrigin(0.5).setDepth(5).setAlpha(0.7);
    this.input.on('pointerdown', () => this.advance());
    playFrontMusic(this, endingData.music);
    this.nextAt = this.time.now + 1400;
  }

  /** 밤하늘 띠 + 먼 산 능선 + 얼어붙은 강(희미한 빛 줄기) */
  private drawBackdrop(): void {
    const g = this.add.graphics().setDepth(0);
    const bands = [0x07080f, 0x0a0c16, 0x0d1020, 0x11152a, 0x151a32];
    bands.forEach((c, i) => g.fillStyle(c, 1).fillRect(0, (i * H * 0.62) / bands.length, W, (H * 0.62) / bands.length + 1));
    // 먼 능선(두 겹)
    g.fillStyle(0x263052, 1);
    for (let x = 0; x <= W; x += 8) {
      const y = H * 0.56 - 26 * Math.abs(Math.sin(x / 140)) - 10 * Math.sin(x / 37);
      g.fillRect(x, y, 8, H - y);
    }
    g.fillStyle(0x1a2140, 1);
    for (let x = 0; x <= W; x += 8) {
      const y = H * 0.66 - 18 * Math.abs(Math.sin(x / 95 + 1.3)) - 6 * Math.sin(x / 23);
      g.fillRect(x, y, 8, H - y);
    }
    // 얼어붙은 강: 차가운 빛 줄기
    g.fillStyle(0x2a3a5a, 1).fillRect(0, H * 0.78, W, 10);
    g.fillStyle(0x4a6a9a, 0.6).fillRect(0, H * 0.78 + 3, W, 2);
    g.fillStyle(0x0a0c14, 1).fillRect(0, H * 0.78 + 10, W, H);
    // 별
    for (let i = 0; i < 60; i++) g.fillStyle(0xc8d4ff, 0.2 + Math.random() * 0.5).fillRect(Math.floor(Math.random() * W), Math.floor(Math.random() * H * 0.45), 1, 1);
    // 글 뒤 옅은 판(읽기 쉽게)
    this.add.rectangle(W / 2, H * 0.42, W, 190, 0x000000, 0.35).setDepth(1);
  }

  private holdMs(text: string): number {
    return endingData.holdMs + text.replace(/\s/g, '').length * endingData.perCharMs;
  }

  /** 다음 단락(지금 것은 사라지고) → 다 보이면 마지막 화면 */
  private advance(): void {
    if (this.phase === 'done') {
      this.scene.start(SceneKey.Menu);
      return;
    }
    if (this.phase === 'credits') return;
    const old = this.current;
    if (old) this.tweens.add({ targets: old, alpha: 0, y: old.y - 10, duration: endingData.fadeMs * 0.6, onComplete: () => old.destroy() });
    const line = endingData.lines[this.idx++];
    if (line === undefined) {
      this.showCredits();
      return;
    }
    const big = !line.includes('\n');
    const o = this.add
      .text(W / 2, H * 0.42 + 8, line, { ...uiText(big ? 26 : 17, big ? '#ffe9b0' : '#efe6d2'), align: 'center', lineSpacing: 10, stroke: '#05060a', strokeThickness: 3 })
      .setOrigin(0.5)
      .setAlpha(0)
      .setDepth(3);
    this.tweens.add({ targets: o, alpha: 1, y: H * 0.42, duration: endingData.fadeMs, delay: old ? endingData.fadeMs * 0.5 : 0, ease: 'Sine.Out' });
    this.current = o;
    this.nextAt = this.time.now + this.holdMs(line) + endingData.fadeMs;
  }

  /** 마지막 화면: 제목 → 함께한 나라들 → 헌사 → 뉴게임+ */
  private showCredits(): void {
    this.phase = 'credits';
    this.current = null;
    const items: { text: string; size: number; color: string; gap: number }[] = [
      { text: endingData.title, size: 34, color: UI.hi, gap: 58 },
      { text: endingData.creditsTitle, size: 14, color: '#c8b890', gap: 26 },
      ...endingData.credits.map((c) => ({ text: c, size: 12, color: UI.text, gap: 40 })),
      { text: `— ${endingData.dedication} —`, size: 14, color: '#efe6d2', gap: 40 },
      { text: endingData.newGamePlus, size: 13, color: UI.hi, gap: 0 },
    ];
    let y = 92;
    items.forEach((it, i) => {
      const o = this.add.text(W / 2, y, it.text, { ...uiText(it.size, it.color), align: 'center', wordWrap: { width: 820 }, stroke: '#05060a', strokeThickness: 3 }).setOrigin(0.5, 0).setAlpha(0).setDepth(3);
      this.tweens.add({ targets: o, alpha: 1, delay: 600 + i * 1100, duration: 1200 });
      y += Math.max(it.gap, o.height + 14);
    });
    this.time.delayedCall(600 + items.length * 1100, () => (this.phase = 'done'));
  }

  override update(time: number, delta: number): void {
    // 눈: 천천히 흔들리며 내림
    const g = this.snowGfx.clear();
    for (const f of this.snow) {
      f.y += (f.v * delta) / 1000;
      f.drift += delta / 900;
      f.x += Math.sin(f.drift) * 0.25;
      if (f.y > H) {
        f.y = -4;
        f.x = Math.random() * W;
      }
      g.fillStyle(0xe8f0ff, f.s === 3 ? 0.8 : 0.5).fillRect(Math.round(f.x), Math.round(f.y), f.s, f.s);
    }
    if (this.controls.justDown('uiConfirm')) this.advance();
    else if (this.phase === 'lines' && time >= this.nextAt) this.advance();
    this.controls.endFrame();
  }
}
