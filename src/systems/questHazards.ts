// 사연 퀘스트의 위험: 포격(붉은 구역)·저격 사선·증원·혹한(체온과 모닥불)·지뢰밭·유빙.
// 자리·판정 계산은 core/quest, 수치는 data/quests.json(hazard 기본값 + 사연별 값). 피해·폭발·적 소환은 전투가 준 함수로만.
import type * as Phaser from 'phaser';
import { Depth } from '../config/depth';
import { manifest } from '../assets/manifest';
import { activeHazards, barragePoint, distToLine, hazardValue, scatter, shortcutMines, sniperAngle, stepCold, windingPath, type Point, type QuestDef, type QuestFile, type QuestHazardDef } from '../core/quest';
import type { Rng } from '../core/rng';
import { ENEMY_COLOR, enemyMark } from '../ui/factionMark';
import { t } from '../i18n';

export interface HazardHooks {
  rng: Rng;
  player(): Point;
  /** 최대 체력 비율 피해(무적·회피·방어 판정은 전투가) */
  hurt(pct: number, x: number, y: number, cause: string): void;
  /** 혹한 피해: 무적 시간을 주지 않고, 쓰러뜨리지는 않음 */
  chill(pct: number): void;
  /** 폭발 연출 + 둘레 적에게 공격력 mult배 */
  explode(x: number, y: number, radius: number, mult: number): void;
  /** 붉은 예고 원과 날아오는 포탄(untilMs에 떨어짐) */
  incoming(x: number, y: number, r: number, fromX: number, fromY: number, untilMs: number): void;
  /** 저격선이 건물에 막히는가(엄폐) */
  covered(x0: number, y0: number, x1: number, y1: number): boolean;
  /** 이 지역 보병 count명이 화면 밖에서 몰려옴 */
  wave(count: number): void;
  audio(cue: string, x?: number, y?: number): void;
  toast(msg: string, color: string): void;
  /** 처음 겪는 위험이면 한 줄 안내(guide.json tips) */
  tip(id: string): void;
}

interface Shell extends Point {
  r: number;
  atMs: number;
  pct: number;
  mult: number;
}
interface Aim extends Point {
  angle: number;
  bornMs: number;
  lockMs: number;
  fireMs: number;
  width: number;
  pct: number;
  locked: boolean;
}
interface Mine extends Point {
  sprite: Phaser.GameObjects.Image;
  /** 밟힌 뒤 터질 시각 */
  boomMs: number | null;
}

/** 저격수가 있는 거리(화면 밖) */
const SNIPER_FAR = 780;
/** 저격선을 몸통 높이로 그림(판정은 발 기준 그대로) */
const TORSO = 22;
const COLD_COLOR = 0x9fd8ff;
const WARM_COLOR = 0xffa040;

export class QuestHazards {
  /** 체온(0~1). 혹한이 아니면 null */
  cold: { ratio: number; warm: boolean } | null = null;
  /** 이동 배율(언 몸·유빙) */
  speedMul = 1;
  /** 모닥불 자리(혹한 중) */
  warmSpots: Point[] = [];

  private readonly ground: Phaser.GameObjects.Graphics;
  private readonly air: Phaser.GameObjects.Graphics;
  private readonly next = new Map<QuestHazardDef, number>();
  private readonly sprites: Phaser.GameObjects.Image[] = [];
  private shells: Shell[] = [];
  private aims: Aim[] = [];
  private tracers: { x0: number; y0: number; x1: number; y1: number; untilMs: number }[] = [];
  private mines: Mine[] = [];
  private mineCfg: { trigger: number; armMs: number; blast: number; pct: number; mult: number } | null = null;
  private coldValue: number | null = null;
  private coldTickAt = 0;
  private coldWarned = false;
  /** 플레이어가 달리는 방향(최근 0.2초쯤의 평균 속도, px/초) */
  private readonly vel = { x: 0, y: 0 };
  private last: Point | null = null;
  /** 발자국 길(지뢰 없는 길) */
  path: Point[] = [];

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly base: QuestFile['hazard'],
    private readonly h: HazardHooks,
  ) {
    this.ground = scene.add.graphics().setDepth(Depth.Decal + 2);
    this.air = scene.add.graphics().setDepth(Depth.Player + 4);
  }

  /** 수락한 순간: 발자국 길을 잇고, 지뢰를 묻고, 유빙을 깖 */
  start(def: QuestDef, spots: Record<string, Point>): void {
    const pr = def.prints;
    const from = pr ? spots[pr.from] : undefined;
    const to = pr ? spots[pr.to] : undefined;
    if (pr && from && to) this.path = windingPath(this.h.rng, from, to, pr.n, pr.amp);
    for (const h of def.hazards ?? []) {
      const c = h.at ? spots[h.at] : undefined;
      if (!c) continue;
      const v = (k: string) => hazardValue(h, this.base[h.type], k);
      if (h.type === 'mines') {
        this.mineCfg = { trigger: v('trigger'), armMs: v('armMs'), blast: v('blast'), pct: v('dmgPct'), mult: v('enemyMult') };
        const out = Object.values(spots).map((p) => ({ ...p, r: v('keepOut') }));
        const clear = pr?.clear ?? 0;
        // 발자국을 버리고 질러가는 길목부터, 나머지는 흩뿌림
        const short = shortcutMines(this.h.rng, this.path, clear, v('gap')).filter((p) => Math.hypot(p.x - c.x, p.y - c.y) <= v('radius') && !out.some((k) => Math.hypot(p.x - k.x, p.y - k.y) < k.r));
        const keep = [...out, ...short.map((p) => ({ ...p, r: v('gap') }))];
        const at = [...short, ...scatter(this.h.rng, c, v('radius'), v('count') - short.length, keep, v('gap'), this.path, clear)];
        for (const p of at) this.mines.push({ ...p, boomMs: null, sprite: this.image('q_mine', p.x, p.y + 6, Depth.Decal + 3) });
        // 표지판: 지뢰밭이 시작되는 길목 양쪽
        const gate = this.path.find((p) => Math.hypot(p.x - c.x, p.y - c.y) < v('radius')) ?? { x: c.x - v('radius'), y: c.y };
        const a = Math.atan2(c.y - gate.y, c.x - gate.x);
        for (const s of [-1, 1]) this.image('q_minesign', gate.x - Math.sin(a) * 74 * s, gate.y + Math.cos(a) * 74 * s, Depth.Unit);
      } else if (h.type === 'slow') {
        for (const p of scatter(this.h.rng, c, v('radius') - 24, 16, [{ ...c, r: 34 }], 52)) this.image(this.h.rng.next() < 0.5 ? 'decal_ice' : 'q_ice', p.x, p.y + 16, Depth.Decal + 1).setAlpha(0.9);
      }
    }
  }

  private image(name: string, x: number, y: number, depth: number): Phaser.GameObjects.Image {
    const img = this.scene.add.image(Math.round(x), Math.round(y), manifest.sprite(name).key).setOrigin(0.5, 1).setDepth(depth).setAlpha(0);
    this.scene.tweens.add({ targets: img, alpha: 1, duration: 400 });
    this.sprites.push(img);
    return img;
  }

  /** 남은 지뢰 수(테스트·표시) */
  get mineCount(): number {
    return this.mines.length;
  }

  update(def: QuestDef, step: number, spots: Record<string, Point>, nowMs: number, dtMs: number): void {
    const p = this.h.player();
    this.track(p, dtMs);
    this.speedMul = 1;
    this.warmSpots = [];
    const g = this.ground.clear();
    const act = activeHazards(def, step);
    if (!act.some((h) => h.type === 'cold')) this.cold = null;
    for (const h of act) {
      const c = h.at ? spots[h.at] : undefined;
      const v = (k: string) => hazardValue(h, this.base[h.type], k);
      const d = c ? Math.hypot(p.x - c.x, p.y - c.y) : 0;
      if (h.type === 'barrage' && c) this.barrage(g, h, { ...c, r: v('radius') }, d, p, v, nowMs);
      else if (h.type === 'sniper') this.sniper(h, p, v, nowMs);
      else if (h.type === 'ambush') this.ambush(h, !c || d <= v('radius'), v, nowMs);
      else if (h.type === 'cold') this.chill(g, h, spots, p, v, nowMs, dtMs);
      else if (h.type === 'slow' && c) {
        g.fillStyle(COLD_COLOR, 0.1).fillCircle(c.x, c.y, v('radius'));
        g.lineStyle(2, COLD_COLOR, 0.45).strokeCircle(c.x, c.y, v('radius'));
        if (d <= v('radius')) {
          this.speedMul = Math.min(this.speedMul, v('mult'));
          this.h.tip('questIce');
        }
      } else if (h.type === 'mines' && c && d <= v('radius') + 60) this.h.tip('questMines');
    }
    // 이미 날아온 포탄·조준·밟은 지뢰는 단계가 바뀌어도 끝까지
    this.tickShells(p, nowMs);
    this.tickAims(p, nowMs);
    this.tickMines(g, p, nowMs);
  }

  private track(p: Point, dtMs: number): void {
    if (this.last && dtMs > 0) {
      const k = Math.min(1, dtMs / 200);
      this.vel.x += (((p.x - this.last.x) * 1000) / dtMs - this.vel.x) * k;
      this.vel.y += (((p.y - this.last.y) * 1000) / dtMs - this.vel.y) * k;
    }
    this.last = { x: p.x, y: p.y };
  }

  /** 포격 구역: 붉은 테두리 안에 포탄이 예고 뒤 떨어짐(가까이 가야 시작 — 화면에 보일 때) */
  private barrage(g: Phaser.GameObjects.Graphics, h: QuestHazardDef, zone: Point & { r: number }, d: number, p: Point, v: (k: string) => number, now: number): void {
    const pulse = 0.5 + 0.5 * Math.sin(now / 240);
    g.fillStyle(ENEMY_COLOR, 0.05 + 0.03 * pulse).fillCircle(zone.x, zone.y, zone.r);
    const n = 40;
    g.lineStyle(2, ENEMY_COLOR, 0.55);
    for (let i = 0; i < n; i += 2) {
      const a = (i / n) * Math.PI * 2 + now / 9000;
      g.beginPath();
      g.arc(zone.x, zone.y, zone.r, a, a + (Math.PI * 2) / n);
      g.strokePath();
    }
    if (d > zone.r + 460) return;
    if (d <= zone.r) this.h.tip('questBarrage');
    if (now < (this.next.get(h) ?? 0)) return;
    this.next.set(h, now + v('everyMs') * (0.8 + 0.4 * this.h.rng.next()));
    const at = barragePoint(this.h.rng, zone, p, v('bias'), v('near'));
    const untilMs = now + v('warnMs');
    const side = this.h.rng.next() < 0.5 ? -1 : 1;
    this.h.incoming(at.x, at.y, v('blast'), at.x + side * (420 + 160 * this.h.rng.next()), at.y - 260, untilMs);
    if (d <= zone.r + 160) this.h.audio('strike_whistle', at.x, at.y);
    this.shells.push({ ...at, r: v('blast'), atMs: untilMs, pct: v('dmgPct'), mult: v('enemyMult') });
  }

  private tickShells(p: Point, now: number): void {
    const due = this.shells.filter((s) => s.atMs <= now);
    if (due.length === 0) return;
    this.shells = this.shells.filter((s) => s.atMs > now);
    for (const s of due) {
      this.h.explode(s.x, s.y, s.r, s.mult);
      if (Math.hypot(p.x - s.x, p.y - s.y) <= s.r) this.h.hurt(s.pct, s.x, s.y, 'lob');
    }
  }

  /** 저격: 달리는 앞쪽에서 붉은 선이 몸을 따라오다(조준) 굳은 뒤(철컥) 발사 — 옆으로 비켜야 함. 건물 뒤면 안 맞음 */
  private sniper(h: QuestHazardDef, p: Point, v: (k: string) => number, now: number): void {
    const next = this.next.get(h) ?? now + 1400;
    if (now < next) {
      this.next.set(h, next);
      return;
    }
    this.next.set(h, now + v('everyMs') * (0.85 + 0.3 * this.h.rng.next()));
    const warn = v('warnMs');
    const run = Math.hypot(this.vel.x, this.vel.y) > 25 ? Math.atan2(this.vel.y, this.vel.x) : null;
    this.aims.push({ x: p.x, y: p.y, angle: sniperAngle(this.h.rng, run, v('lead'), v('spread')), bornMs: now, lockMs: now + warn * v('lockFrac'), fireMs: now + warn, width: v('width'), pct: v('dmgPct'), locked: false });
    this.h.audio('select', p.x, p.y);
    this.h.tip('questSniper');
  }

  private tickAims(p: Point, now: number): void {
    const g = this.air.clear();
    for (const a of this.aims) {
      const ca = Math.cos(a.angle);
      const sa = Math.sin(a.angle);
      if (!a.locked) {
        a.x = p.x;
        a.y = p.y;
        if (now >= a.lockMs) {
          a.locked = true;
          this.h.audio('timer_beep', a.x, a.y);
        }
      }
      const x0 = a.x - ca * SNIPER_FAR;
      const y0 = a.y - sa * SNIPER_FAR;
      const x1 = a.x + ca * SNIPER_FAR;
      const y1 = a.y + sa * SNIPER_FAR;
      if (now >= a.fireMs) {
        this.h.audio('sniper_shot', a.x, a.y);
        const hit = distToLine(p.x, p.y, a.x, a.y, a.angle) <= a.width;
        const safe = hit && this.h.covered(x0, y0, p.x, p.y);
        this.tracers.push({ x0, y0: y0 - TORSO, x1: safe ? p.x - ca * 40 : x1, y1: (safe ? p.y - sa * 40 : y1) - TORSO, untilMs: now + 110 });
        if (hit && !safe) this.h.hurt(a.pct, x0, y0, 'aim');
        continue;
      }
      if (a.locked) {
        // 굳은 사선: 맞는 폭을 띠로 보여 줌
        const on = Math.floor(now / 60) % 2 === 0;
        const w = a.width;
        const quad = [
          { x: x0 - sa * w, y: y0 + ca * w - TORSO },
          { x: x1 - sa * w, y: y1 + ca * w - TORSO },
          { x: x1 + sa * w, y: y1 - ca * w - TORSO },
          { x: x0 + sa * w, y: y0 - ca * w - TORSO },
        ];
        g.fillStyle(ENEMY_COLOR, on ? 0.34 : 0.2).fillPoints(quad, true);
        g.lineStyle(2, on ? 0xffe0d0 : ENEMY_COLOR, 1).lineBetween(x0, y0 - TORSO, x1, y1 - TORSO);
      } else {
        const k = Math.max(0, Math.min(1, (now - a.bornMs) / Math.max(1, a.lockMs - a.bornMs)));
        g.lineStyle(1, ENEMY_COLOR, 0.35 + 0.5 * k).lineBetween(x0, y0 - TORSO, x1, y1 - TORSO);
        const r = 34 - 18 * k;
        g.lineStyle(2, ENEMY_COLOR, 0.5 + 0.5 * k).strokeCircle(a.x, a.y - TORSO, r);
        for (let i = 0; i < 4; i++) {
          const b = (i * Math.PI) / 2;
          g.lineBetween(a.x + Math.cos(b) * (r - 5), a.y - TORSO + Math.sin(b) * (r - 5), a.x + Math.cos(b) * (r + 6), a.y - TORSO + Math.sin(b) * (r + 6));
        }
      }
    }
    this.aims = this.aims.filter((a) => now < a.fireMs);
    this.tracers = this.tracers.filter((s) => now < s.untilMs);
    for (const s of this.tracers) {
      g.lineStyle(5, 0xffb060, 0.5).lineBetween(s.x0, s.y0, s.x1, s.y1);
      g.lineStyle(2, 0xfffbe8, 1).lineBetween(s.x0, s.y0, s.x1, s.y1);
    }
  }

  /** 증원: 구역에 들어선 순간, 그 뒤 everyMs마다(구역 안에 있는 동안) */
  private ambush(h: QuestHazardDef, near: boolean, v: (k: string) => number, now: number): void {
    const next = this.next.get(h);
    if (next === undefined && !h.at) {
      this.next.set(h, now + 1200);
      return;
    }
    if (!near || now < (next ?? 0)) return;
    if (next === undefined) this.h.audio('debuff');
    this.next.set(h, now + v('everyMs'));
    this.h.wave(Math.round(v('count')));
    this.h.toast(t('battle.quest.ambush'), '#ff8060');
  }

  /** 혹한: 체온이 내려가고 모닥불·사람 곁에서 오름. 바닥나면 조금씩 다치고 느려짐 */
  private chill(g: Phaser.GameObjects.Graphics, h: QuestHazardDef, spots: Record<string, Point>, p: Point, v: (k: string) => number, now: number, dt: number): void {
    const r = v('warmRadius');
    const max = v('max');
    let warm = false;
    for (const id of (h.warm as string[] | undefined) ?? []) {
      const c = spots[id];
      if (!c) continue;
      this.warmSpots.push(c);
      if (Math.hypot(p.x - c.x, p.y - c.y) <= r) warm = true;
      const f = 0.9 + 0.1 * Math.sin(now / 130 + c.x);
      for (const [k, a] of [[1, 0.07], [0.7, 0.08], [0.42, 0.1]] as const) g.fillStyle(WARM_COLOR, a).fillCircle(c.x, c.y, r * k * f);
      g.lineStyle(1, WARM_COLOR, 0.55).strokeCircle(c.x, c.y, r);
    }
    this.coldValue = stepCold(this.coldValue ?? max, warm, dt, { max, drainPerSec: v('drainPerSec'), warmPerSec: v('warmPerSec') });
    this.cold = { ratio: this.coldValue / max, warm };
    this.h.tip('questCold');
    if (this.coldValue > max * 0.5) this.coldWarned = false;
    else if (!this.coldWarned && this.coldValue <= max * 0.3) {
      this.coldWarned = true;
      this.h.toast(t('battle.quest.freezing'), '#9fd8ff');
      this.h.audio('debuff');
    }
    if (this.coldValue > 0) return;
    this.speedMul = Math.min(this.speedMul, v('slow'));
    if (now < this.coldTickAt) return;
    this.coldTickAt = now + v('tickMs');
    this.h.chill(v('dmgPct'));
  }

  private tickMines(g: Phaser.GameObjects.Graphics, p: Point, now: number): void {
    const c = this.mineCfg;
    if (!c) return;
    const boom: Mine[] = [];
    for (const m of this.mines) {
      if (m.boomMs === null) {
        if (Math.hypot(p.x - m.x, p.y - m.y) <= c.trigger) this.arm(m, now + c.armMs);
        else if (Math.hypot(p.x - m.x, p.y - m.y) < 170) enemyMark(g, m.x, m.y, ENEMY_COLOR, 0.55, 11);
        continue;
      }
      if (now >= m.boomMs) boom.push(m);
      else {
        const on = Math.floor(now / 60) % 2 === 0;
        m.sprite.setTint(on ? 0xff6040 : 0xffffff);
        g.fillStyle(ENEMY_COLOR, on ? 0.34 : 0.18).fillCircle(m.x, m.y, c.blast);
        g.lineStyle(2, ENEMY_COLOR, 1).strokeCircle(m.x, m.y, c.blast);
      }
    }
    if (boom.length === 0) return;
    this.mines = this.mines.filter((m) => !boom.includes(m));
    for (const m of boom) {
      m.sprite.destroy();
      this.h.explode(m.x, m.y, c.blast, c.mult);
      if (Math.hypot(p.x - m.x, p.y - m.y) <= c.blast) this.h.hurt(c.pct, m.x, m.y, 'mine');
      this.trip(m.x, m.y, c.blast, now + c.armMs * 0.45);
    }
  }

  private arm(m: Mine, atMs: number): void {
    if (m.boomMs !== null) return;
    m.boomMs = atMs;
    this.h.audio('mine_arm', m.x, m.y);
  }

  /** 폭발이 가까운 지뢰를 건드림: 연쇄 폭발(아군 수류탄·포격으로 길을 열 수도 있음) */
  trip(x: number, y: number, r: number, atMs: number): void {
    for (const m of this.mines) if (Math.hypot(m.x - x, m.y - y) <= r) this.arm(m, atMs);
  }

  destroy(): void {
    this.ground.destroy();
    this.air.destroy();
    for (const s of this.sprites) {
      if (!s.active) continue;
      this.scene.tweens.killTweensOf(s);
      this.scene.tweens.add({ targets: s, alpha: 0, duration: 400, onComplete: () => s.destroy() });
    }
    this.mines = [];
    this.shells = [];
    this.aims = [];
  }
}
