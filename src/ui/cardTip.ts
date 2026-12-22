import * as Phaser from 'phaser';
import { LOGICAL_WIDTH } from '../config/display';
import { uiText } from './text';

/** 카드 설명 상자: 이름(병과 색, 크게) · 병과·등급(작게) · 효과. 내용이 바뀌면 살짝 튀어 오름(손패 바로 위) */
export class CardTip {
  private readonly box: Phaser.GameObjects.Container;
  private readonly bg: Phaser.GameObjects.Graphics;
  private readonly name: Phaser.GameObjects.Text;
  private readonly meta: Phaser.GameObjects.Text;
  private readonly desc: Phaser.GameObjects.Text;
  private key = '';

  constructor(private readonly scene: Phaser.Scene) {
    this.bg = scene.add.graphics();
    this.name = scene.add.text(10, 6, '', { ...uiText(14, '#ffffff'), stroke: '#050403', strokeThickness: 3 }).setOrigin(0, 0);
    this.meta = scene.add.text(10, 0, '', { ...uiText(11, '#b8ac90'), stroke: '#050403', strokeThickness: 2 }).setOrigin(0, 0);
    this.desc = scene.add.text(10, 0, '', { ...uiText(13, '#f6efe0'), stroke: '#050403', strokeThickness: 3, wordWrap: { width: 250 } }).setOrigin(0, 0);
    this.box = scene.add.container(0, 0, [this.bg, this.name, this.meta, this.desc]).setDepth(1070).setVisible(false);
  }

  /** (x, 아래쪽 y) 위에 띄움. color = 병과 색 */
  show(x: number, bottom: number, name: string, meta: string, desc: string, color: string): void {
    const key = `${name}|${meta}|${desc}`;
    if (key !== this.key) {
      this.key = key;
      this.name.setText(name).setColor(color);
      this.meta.setText(meta).setY(6 + this.name.height);
      this.desc.setText(desc).setY(this.meta.y + this.meta.height + 3);
      const w = Math.ceil(Math.max(this.name.width, this.meta.width, this.desc.width) + 20);
      const h = Math.ceil(this.desc.y + this.desc.height + 7);
      const c = Phaser.Display.Color.HexStringToColor(color).color;
      this.bg.clear();
      this.bg.fillStyle(0x080604, 0.86).fillRect(0, 0, w, h);
      this.bg.fillStyle(c, 1).fillRect(0, 0, w, 3);
      this.bg.lineStyle(1, c, 0.6).strokeRect(0, 0, w, h);
      this.box.setSize(w, h);
      // 튀어 오름
      this.box.setScale(0.9).setAlpha(0.4);
      this.scene.tweens.killTweensOf(this.box);
      this.scene.tweens.add({ targets: this.box, scale: 1, alpha: 1, duration: 120, ease: 'Back.Out' });
    }
    const w = this.box.width;
    const h = this.box.height;
    const left = Math.max(6, Math.min(LOGICAL_WIDTH - w - 6, x - w / 2));
    this.box.setPosition(Math.round(left), Math.round(bottom - h)).setVisible(true);
  }

  hide(): void {
    if (!this.box.visible) return;
    this.box.setVisible(false);
    this.key = '';
  }

  destroy(): void {
    this.box.destroy();
  }
}
