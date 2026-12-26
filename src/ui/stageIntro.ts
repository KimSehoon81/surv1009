import * as Phaser from 'phaser';
import cfg from '../data/stageIntro.json';
import { LOGICAL_HEIGHT, LOGICAL_WIDTH } from '../config/display';
import { uiText } from './text';

// 전투 시작 자막: 영화 띠 → 작전 번호 → 날짜 도장 쾅 → 지역 이름이 한 글자씩 떨어지고 불타는 밑줄 → 배경 두 줄(타자) → 글자가 불씨로 흩어지며 사라짐.
// 그동안 아래에서 불씨가 피어오르고 연기가 흐르고 재가 떨어진다(6·25 전장의 밤). 수치는 data/stageIntro.json

export interface StageIntroInfo {
  label: string;
  date: string;
  title: string;
  place: string;
  lines: readonly string[];
  goal: string;
}

const W = LOGICAL_WIDTH;
const H = LOGICAL_HEIGHT;
const hex = (s: string): number => Phaser.Display.Color.HexStringToColor(s).color;
const range = (r: readonly number[]): { min: number; max: number } => ({ min: r[0] ?? 0, max: r[1] ?? r[0] ?? 0 });

function textures(scene: Phaser.Scene): void {
  const make = (key: string, size: number, draw: (ctx: CanvasRenderingContext2D) => void) => {
    if (scene.textures.exists(key)) return;
    const c = scene.textures.createCanvas(key, size, size);
    if (!c) return;
    draw(c.context);
    c.refresh();
  };
  make('intro_ember', 6, (ctx) => {
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.fillRect(1, 1, 4, 4);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(2, 2, 2, 2);
  });
  make('intro_smoke', 48, (ctx) => {
    const g = ctx.createRadialGradient(24, 24, 0, 24, 24, 24);
    g.addColorStop(0, 'rgba(70,64,60,0.9)');
    g.addColorStop(0.6, 'rgba(50,46,44,0.45)');
    g.addColorStop(1, 'rgba(40,36,34,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 48, 48);
  });
  make('intro_ash', 3, (ctx) => {
    ctx.fillStyle = '#b0aaa0';
    ctx.fillRect(0, 0, 2, 2);
  });
}

export class StageIntro {
  private readonly objs: Phaser.GameObjects.GameObject[] = [];
  private readonly emitters: Phaser.GameObjects.Particles.ParticleEmitter[] = [];
  private texts: Phaser.GameObjects.GameObject[] = [];
  private outStarted = false;
  private finished = false;
  private outTimer: Phaser.Time.TimerEvent | null = null;
  private readonly burst: Phaser.GameObjects.Particles.ParticleEmitter;

  constructor(
    private readonly scene: Phaser.Scene,
    info: StageIntroInfo,
    private readonly onDone: () => void,
    private readonly sfx: (cue: string) => void = () => undefined,
  ) {
    textures(scene);
    const D = 2000;
    const add = <T extends Phaser.GameObjects.GameObject>(o: T): T => {
      this.objs.push(o);
      (o as unknown as { setDepth(d: number): void }).setDepth(D);
      return o;
    };
    // 어둡게 + 영화 띠
    const dim = add(scene.add.rectangle(0, 0, W, H, 0x000000, 0).setOrigin(0));
    scene.tweens.add({ targets: dim, fillAlpha: cfg.dim, duration: 350 });
    const top = add(scene.add.rectangle(0, 0, W, cfg.bar, 0x000000, 1).setOrigin(0, 1));
    const bot = add(scene.add.rectangle(0, H, W, cfg.bar, 0x000000, 1).setOrigin(0, 0));
    scene.tweens.add({ targets: top, y: cfg.bar, duration: 380, ease: 'Cubic.Out' });
    scene.tweens.add({ targets: bot, y: H - cfg.bar, duration: 380, ease: 'Cubic.Out' });

    // 파티클: 불씨(아래에서 피어오름) · 연기(흐름) · 재(떨어짐)
    const E = cfg.embers;
    this.emitters.push(
      add(
        scene.add.particles(0, H - cfg.bar, 'intro_ember', {
          x: { min: 0, max: W },
          speedY: range(E.speedY),
          speedX: range(E.speedX),
          lifespan: range(E.lifespan),
          frequency: E.frequency,
          scale: { start: 1.5, end: 0.3 },
          alpha: { start: 1, end: 0 },
          tint: E.colors.map(hex),
          blendMode: 'ADD',
          quantity: 2,
        }),
      ),
    );
    const S = cfg.smoke;
    this.emitters.push(
      add(
        scene.add.particles(-30, 0, 'intro_smoke', {
          y: { min: H * 0.45, max: H - cfg.bar },
          speedX: range(S.speedX),
          speedY: { min: -8, max: -2 },
          lifespan: range(S.lifespan),
          frequency: S.frequency,
          scale: { start: 2.2, end: 5.5 },
          alpha: { start: S.alpha, end: 0 },
        }),
      ),
    );
    const A = cfg.ash;
    this.emitters.push(
      add(
        scene.add.particles(0, cfg.bar, 'intro_ash', {
          x: { min: 0, max: W },
          speedY: range(A.speedY),
          speedX: { min: -10, max: 14 },
          lifespan: range(A.lifespan),
          frequency: A.frequency,
          alpha: { start: 0.8, end: 0 },
          rotate: { min: 0, max: 360 },
        }),
      ),
    );
    // 터지는 불씨(도장·글자 사라짐에 씀)
    this.burst = add(
      scene.add.particles(0, 0, 'intro_ember', {
        speed: { min: 40, max: 180 },
        angle: { min: 200, max: 340 },
        gravityY: 60,
        lifespan: { min: 500, max: 1100 },
        scale: { start: 1.8, end: 0 },
        alpha: { start: 1, end: 0 },
        tint: E.colors.map(hex),
        blendMode: 'ADD',
        emitting: false,
      }),
    );

    const cy = H * 0.42;
    // 늦게 시작하는 연출은 모두 장면 시계(delayedCall)로: 트윈 delay와 시계가 섞이면 순서가 어긋남
    const later = (ms: number, fn: () => void) => scene.time.delayedCall(ms, () => {
      if (!this.outStarted) fn();
    });
    // 작전 번호 · 지역
    const label = add(scene.add.text(W / 2, cy - 92, info.label, { ...uiText(12, cfg.colors.label), letterSpacing: 3 }).setOrigin(0.5).setAlpha(0));
    later(cfg.labelAt, () => scene.tweens.add({ targets: label, alpha: 1, duration: 400 }));
    // 날짜 도장: 크게 떨어져 쾅
    const stampText = scene.add.text(0, 0, info.date, { ...uiText(18, '#fff4e8'), letterSpacing: 2 }).setOrigin(0.5);
    const sw = stampText.width + 26;
    const stampBg = scene.add.graphics();
    stampBg.fillStyle(0x1a0606, 1).fillRect(-sw / 2 - 2, -17, sw + 4, 34);
    stampBg.fillStyle(hex(cfg.colors.stamp), 1).fillRect(-sw / 2, -15, sw, 30);
    stampBg.fillStyle(0xe85a44, 1).fillRect(-sw / 2, -15, sw, 2);
    const stamp = add(scene.add.container(W / 2, cy - 58, [stampBg, stampText]).setAlpha(0).setScale(2.6).setAngle(-4));
    scene.time.delayedCall(cfg.stampAt, () => {
      if (this.outStarted) return;
      scene.tweens.add({ targets: stamp, alpha: 1, scale: 1, angle: -2, duration: 170, ease: 'Quad.In' });
      scene.time.delayedCall(170, () => {
        if (this.outStarted) return;
        scene.cameras.main.shake(140, 0.006);
        this.burst.explode(26, W / 2, cy - 58);
        this.sfx('seal_stamp');
      });
    });
    // 지역 이름: 글자마다 위에서 떨어짐 → 불타는 밑줄이 왼쪽부터
    const titleStyle = { ...uiText(34, cfg.colors.title), stroke: '#2a0804', strokeThickness: 6 };
    const measure = scene.add.text(0, 0, info.title, titleStyle);
    const tw = measure.width;
    measure.destroy();
    let x = W / 2 - tw / 2;
    const chars = [...info.title];
    const letters: Phaser.GameObjects.Text[] = [];
    chars.forEach((ch, i) => {
      const l = add(scene.add.text(x, cy - 30, ch, titleStyle).setOrigin(0, 0.5).setAlpha(0));
      x += l.width;
      letters.push(l);
      later(cfg.titleAt + i * cfg.charMs, () => scene.tweens.add({ targets: l, alpha: 1, y: cy, duration: 220, ease: 'Back.Out' }));
    });
    const burnAt = cfg.titleAt + chars.length * cfg.charMs + 120;
    const burn = add(scene.add.rectangle(W / 2 - tw / 2, cy + 26, 0, 3, hex(cfg.colors.burn), 1).setOrigin(0, 0.5));
    const glow = add(scene.add.rectangle(W / 2 - tw / 2, cy + 26, 0, 9, hex(cfg.colors.burn), 0.25).setOrigin(0, 0.5).setBlendMode(Phaser.BlendModes.ADD));
    scene.time.delayedCall(burnAt, () => {
      if (this.outStarted) return;
      this.sfx('explode');
      scene.cameras.main.shake(220, 0.004);
      const head = { w: 0 };
      scene.tweens.add({
        targets: head,
        w: tw,
        duration: 420,
        ease: 'Cubic.Out',
        onUpdate: () => {
          // 사라지는 중이거나 정리된 뒤(화면이 버벅여 트윈이 늦게 끝남)면 건드리지 않음
          if (this.outStarted) return;
          burn.width = head.w;
          glow.width = head.w;
          if (Math.random() < 0.6) this.burst.explode(2, W / 2 - tw / 2 + head.w, cy + 26);
        },
      });
    });
    // 장소 + 배경 두 줄(타자 치듯)
    const place = add(scene.add.text(W / 2, cy + 44, info.place, { ...uiText(13, cfg.colors.label) }).setOrigin(0.5).setAlpha(0));
    later(cfg.placeAt, () => scene.tweens.add({ targets: place, alpha: 1, duration: 400 }));
    let t0 = cfg.linesAt;
    info.lines.forEach((line, i) => {
      const o = add(scene.add.text(W / 2, cy + 76 + i * 24, '', { ...uiText(15, cfg.colors.line), stroke: '#05060a', strokeThickness: 3 }).setOrigin(0.5));
      const cs = [...line];
      const at = t0;
      scene.time.delayedCall(at, () => {
        let n = 0;
        scene.time.addEvent({
          delay: cfg.typeMs,
          repeat: cs.length - 1,
          callback: () => {
            if (this.outStarted) return;
            n++;
            o.setText(cs.slice(0, n).join(''));
          },
        });
      });
      t0 += cs.length * cfg.typeMs + 250;
      this.texts.push(o);
    });
    const goal = add(scene.add.text(W / 2, H - cfg.bar - 18, info.goal, { ...uiText(12, '#ffe14d'), stroke: '#0a0604', strokeThickness: 3 }).setOrigin(0.5).setAlpha(0));
    later(t0, () => scene.tweens.add({ targets: goal, alpha: 1, duration: 400 }));
    this.texts.push(label, stamp, ...letters, burn, glow, place, goal);
    this.outTimer = scene.time.delayedCall(t0 + cfg.holdMs, () => this.out());
  }

  /** 건너뛰기(확인·클릭): 바로 사라짐 단계로 */
  skip(): void {
    this.out();
  }

  get done(): boolean {
    return this.finished;
  }

  /** 사라짐: 글자가 위로 떠오르며 흐려지고 그 자리에서 불씨가 흩어짐, 띠가 걷힘 */
  private out(): void {
    if (this.outStarted) return;
    this.outStarted = true;
    this.outTimer?.remove();
    const s = this.scene;
    for (const o of this.texts) {
      const b = (o as unknown as { getBounds?: () => Phaser.Geom.Rectangle }).getBounds?.();
      if (b && b.width > 0) {
        const n = Math.min(60, Math.round(b.width / 7));
        for (let i = 0; i < n; i++) this.burst.explode(1, b.x + Math.random() * b.width, b.y + Math.random() * b.height);
      }
      s.tweens.add({ targets: o, alpha: 0, y: '-=14', duration: cfg.outMs * 0.8, ease: 'Quad.In' });
    }
    for (const e of this.emitters) e.stop();
    const [dim, top, bot] = this.objs as Phaser.GameObjects.Rectangle[];
    if (dim) s.tweens.add({ targets: dim, fillAlpha: 0, duration: cfg.outMs });
    if (top) s.tweens.add({ targets: top, y: 0, duration: cfg.outMs, ease: 'Cubic.In' });
    if (bot) s.tweens.add({ targets: bot, y: H, duration: cfg.outMs, ease: 'Cubic.In' });
    s.time.delayedCall(cfg.outMs, () => {
      this.finished = true;
      this.onDone();
    });
    // 남은 불씨가 다 사라진 뒤 정리
    s.time.delayedCall(cfg.outMs + 1400, () => this.destroy());
  }

  destroy(): void {
    for (const o of this.objs) o.destroy();
    this.objs.length = 0;
  }
}
