import type * as Phaser from 'phaser';
import feelData from '../data/feel.json';
import combat from '../data/combat.json';
import { FRAME_MS, parseColor } from '../core/feel';
import { phaseMs, type AttackEvent, type AttackSpec } from '../core/enemyAttack';
import { Depth } from '../config/depth';
import type { Enemy } from '../entities/Enemy';
import type { AudioSink } from './audio';
import type { Feel } from './feel';
import { enemyMark } from '../ui/factionMark';
import { uiText } from '../ui/text';
import { t } from '../i18n';

const TM = feelData.threatMarker;
const RED = parseColor(TM.color);
const GUARD = parseColor(feelData.guardRing.guard);
const WEAK = parseColor(feelData.guardRing.weak);

/**
 * 바리케이드 자리: ring이 있으면 목표 둘레(가로·세로를 고리 방향에 맞춤, 사이사이 틈), 없으면 쏜 쪽에서 목표 쪽 앞 offset px에 하나(엄폐물)
 */
export function barricadePoints(ex: number, ey: number, tx: number, ty: number, b: NonNullable<AttackSpec['barricade']>): { x: number; y: number; w: number; h: number }[] {
  const along = (dx: number, dy: number) => (Math.abs(dx) > Math.abs(dy) ? { w: b.h, h: b.w } : { w: b.w, h: b.h });
  if (b.ring) {
    const n = b.count ?? 6;
    return Array.from({ length: n }, (_, i) => {
      const a = (i / n) * Math.PI * 2;
      const dx = Math.cos(a);
      const dy = Math.sin(a);
      return { x: tx + dx * b.ring!, y: ty + dy * b.ring! * 0.75, ...along(dx, dy) };
    });
  }
  const d = Math.hypot(tx - ex, ty - ey) || 1;
  const dx = (tx - ex) / d;
  const dy = (ty - ey) / d;
  const off = b.offset ?? 36;
  return [{ x: ex + dx * off, y: ey + dy * off, ...along(dx, dy) }];
}

/** 소환 자리: 목표 둘레 고리에 고르게 */
export function summonPoints(tx: number, ty: number, s: { count: number; ring: number }): { x: number; y: number }[] {
  return Array.from({ length: s.count }, (_, i) => {
    const a = (i / s.count) * Math.PI * 2;
    return { x: tx + Math.cos(a) * s.ring, y: ty + Math.sin(a) * s.ring * 0.75 };
  });
}

/** 곡사 탄착점: 목표 하나 + count−1개를 spread 반지름 고리에 고르게 */
export function lobPoints(tx: number, ty: number, spec: AttackSpec, fromX = tx, fromY = ty): { x: number; y: number }[] {
  const n = Math.max(1, spec.count ?? 1);
  if (spec.pattern === 'ring') {
    // 포위 포격: 목표 둘레 고리만(가운데는 비움 — 가운데에 서거나 고리 밖으로 빠져야 함)
    const r = spec.spread ?? 90;
    return Array.from({ length: n }, (_, i) => {
      const a = (i / n) * Math.PI * 2;
      return { x: tx + Math.cos(a) * r, y: ty + Math.sin(a) * r * 0.7 };
    });
  }
  if (spec.pattern === 'line') {
    // 탄막선: 쏜 쪽 → 목표 축을 따라 목표를 가운데로(옆으로 비켜야 피함)
    const d = Math.hypot(tx - fromX, ty - fromY) || 1;
    const ux = (tx - fromX) / d;
    const uy = (ty - fromY) / d;
    const gap = spec.spread ?? 60;
    return Array.from({ length: n }, (_, i) => ({ x: tx + ux * gap * (i - (n - 1) / 2), y: ty + uy * gap * (i - (n - 1) / 2) }));
  }
  const pts = [{ x: tx, y: ty }];
  for (let i = 1; i < n; i++) {
    const a = ((i - 1) / (n - 1)) * Math.PI * 2;
    pts.push({ x: tx + Math.cos(a) * (spec.spread ?? 60), y: ty + Math.sin(a) * (spec.spread ?? 60) * 0.7 });
  }
  return pts;
}

/** 적 공격 예고 모양(붉은 공용 마커): 원(착탄 지점)·선(돌진 경로)·부채꼴(사격 범위) */
export type ThreatShape =
  | { kind: 'circle'; x: number; y: number; r: number }
  | { kind: 'line'; x: number; y: number; dirX: number; dirY: number; length: number; width: number }
  | { kind: 'fan'; x: number; y: number; dirX: number; dirY: number; range: number; angleDeg: number };

interface Threat {
  shape: ThreatShape;
  startMs: number;
  untilMs: number;
}

interface Shell {
  fromX: number;
  fromY: number;
  tx: number;
  ty: number;
  startMs: number;
  untilMs: number;
}

export interface EnemyAttackHost {
  feel: Feel;
  audio: AudioSink;
  /** 적 공격이 플레이어에게(공격력, 출처 위치). 무적·보호막·방어 판정은 호출부가 */
  hitPlayer(attack: number, fromX: number, fromY: number, cause: string): void;
  /** 포탄이 떨어진 자리(주변 생활이 놀라 떠남) */
  blast?(x: number, y: number, r: number): void;
  /** 이 적의 공격 빈도 배율(기본 1) */
  attackRate?(e: Enemy): number;
  /** 피해 장판(화염방사병, systems/hazards) */
  placeHazard?(x: number, y: number, spec: AttackSpec, attack: number): void;
  /** 적 지뢰 설치(공병, systems/mines faction enemy) */
  placeMine?(x: number, y: number, mine: NonNullable<AttackSpec['mine']>, attack: number): void;
  /** 보스 포위 명령: 그 자리에 적 소환 */
  summon?(id: string, x: number, y: number): void;
  /** 살아 있는 그 적 수(소환 상한) */
  aliveCount?(id: string): number;
  /** 연출 큐(타임라인 원자 재사용) */
  cue?(name: string, x: number, y: number): void;
  /** 선분이 장애물에 막히는지(조준 사격 엄폐) */
  blocks?(x0: number, y0: number, x1: number, y1: number): boolean;
  /** 바리케이드 세우기(E27 공병·E30 보스) */
  placeBarricade?(x: number, y: number, w: number, h: number, lifeMs: number, hp: number): void;
  /** 단계 이벤트 알림(보스 작전 카드 HUD 등) */
  onEvent?(e: Enemy, ev: AttackEvent, spec: AttackSpec): void;
  player(): { x: number; y: number };
}

/**
 * 적 공격 실행: 단계 이벤트를 받아 붉은 예고 마커·포탄 비행·착탄 피해를 처리하고,
 * 방어 자세·약점 노출 고리를 그린다. 시간은 전투 시계.
 */
export class EnemyAttackSystem {
  private threats: Threat[] = [];
  private shells: Shell[] = [];
  /** 저격 탄도(아주 짧게) */
  private tracers: { x1: number; y1: number; x2: number; y2: number; untilMs: number }[] = [];
  private readonly gfx: Phaser.GameObjects.Graphics;
  private readonly air: Phaser.GameObjects.Graphics;
  /** 보스 작전 카드 충전 중 약점 표시(깜박임·조준선·글자) */
  private readonly weakGfx: Phaser.GameObjects.Graphics;
  private readonly weakLabel: Phaser.GameObjects.Text;
  private readonly blinking = new Set<Enemy>();

  constructor(
    scene: Phaser.Scene,
    private readonly host: EnemyAttackHost,
  ) {
    this.gfx = scene.add.graphics().setDepth(Depth.Decal + 1);
    this.air = scene.add.graphics().setDepth(Depth.Projectile);
    this.weakGfx = scene.add.graphics().setDepth(Depth.Player + 6);
    this.weakLabel = scene.add
      .text(0, 0, t('battle.weakPoint'), { ...uiText(16, '#ffe14d'), stroke: '#3a0a00', strokeThickness: 4 })
      .setOrigin(0.5, 1)
      .setDepth(Depth.Player + 7)
      .setVisible(false);
  }

  get activeThreats(): number {
    return this.threats.length;
  }

  /** 붉은 예고 마커(ms 동안, 마지막 4프레임 수축) */
  telegraph(shape: ThreatShape, nowMs: number, ms: number): void {
    this.threats.push({ shape, startMs: nowMs, untilMs: nowMs + ms });
  }

  attackRate(e: Enemy): number {
    return this.host.attackRate?.(e) ?? 1;
  }

  onAttack(e: Enemy, ev: AttackEvent, nowMs: number): void {
    const spec = e.attacks[ev.index] as AttackSpec | undefined;
    if (!spec) return;
    this.host.onEvent?.(e, ev, spec);
    // 조합(최종 보스 '총결산'): 하위 부품을 같은 단계에서 함께(예고·발동 시각은 조합 부품 것)
    if (spec.type === 'combo') {
      for (const sub of spec.parts ?? []) this.runSpec(e, ev, sub, nowMs);
      return;
    }
    this.runSpec(e, ev, spec, nowMs);
  }

  private runSpec(e: Enemy, ev: AttackEvent, spec: AttackSpec, nowMs: number): void {
    const st = e.atk;
    const tele = phaseMs(spec, 'telegraph', combat.minTelegraphMs);
    const cause = (kind: string) => (e.tier === 'boss' ? `boss:${kind}` : kind);
    if (spec.type === 'lob') {
      const pts = lobPoints(st.tx, st.ty, spec, e.x, e.y);
      if (ev.type === 'telegraph') {
        // 예고 시간 = 포탄 비행 시간(쏘는 순간 마커, 떨어지는 순간 피해)
        for (const p of pts) {
          this.telegraph({ kind: 'circle', x: p.x, y: p.y, r: spec.radius ?? 40 }, nowMs, tele);
          this.shells.push({ fromX: e.x, fromY: e.y, tx: p.x, ty: p.y, startMs: nowMs, untilMs: nowMs + tele });
        }
        e.trigger('attack', nowMs);
        this.host.audio.play('enemy_mortar', e.x, e.y);
      } else if (ev.type === 'active') {
        const p = this.host.player();
        const r = (spec.radius ?? 40) + combat.playerRadius;
        let hit = false;
        for (const q of pts) {
          this.host.feel.hit('impact_s', q.x, q.y - combat.bodyOffsetY * 0.4, { groundY: q.y });
          this.host.blast?.(q.x, q.y, spec.radius ?? 40);
          if (!hit && (p.x - q.x) ** 2 + (p.y - q.y) ** 2 <= r * r) hit = true;
        }
        if (hit) this.host.hitPlayer(e.attack * (spec.damage ?? 1), st.tx, st.ty, cause('lob'));
      }
    } else if (spec.type === 'chargeDash') {
      if (ev.type === 'telegraph') {
        const length = ((spec.speed ?? 300) * spec.activeMs) / 1000;
        this.telegraph({ kind: 'line', x: e.x, y: e.y, dirX: st.dirX, dirY: st.dirY, length, width: spec.width ?? 40 }, nowMs, tele);
        e.trigger('attack', nowMs);
      }
    } else if (spec.type === 'hazardZone') {
      if (ev.type === 'telegraph') {
        this.telegraph({ kind: 'circle', x: st.tx, y: st.ty, r: spec.radius ?? 40 }, nowMs, tele);
        e.trigger('attack', nowMs);
      } else if (ev.type === 'active') this.host.placeHazard?.(st.tx, st.ty, spec, e.attack * (spec.damage ?? 1));
    } else if (spec.type === 'summon' && spec.summon) {
      const pts = summonPoints(st.tx, st.ty, spec.summon);
      if (ev.type === 'telegraph') {
        for (const q of pts) this.telegraph({ kind: 'circle', x: q.x, y: q.y, r: 18 }, nowMs, tele);
        e.trigger('skill', nowMs);
      } else if (ev.type === 'active') {
        const room = Math.max(0, (spec.summon.max ?? Infinity) - (this.host.aliveCount?.(spec.summon.enemy) ?? 0));
        for (const q of pts.slice(0, room)) this.host.summon?.(spec.summon.enemy, q.x, q.y);
      }
    } else if (spec.type === 'strafe') {
      // 띠: 쏜 쪽 → 목표 방향으로 목표를 가운데 둔 length 길이
      const len = spec.length ?? 640;
      const w = spec.width ?? 40;
      const d = Math.hypot(st.tx - e.x, st.ty - e.y) || 1;
      const ux = (st.tx - e.x) / d;
      const uy = (st.ty - e.y) / d;
      const sx = st.tx - ux * (len / 2);
      const sy = st.ty - uy * (len / 2);
      if (ev.type === 'telegraph') {
        this.telegraph({ kind: 'line', x: sx, y: sy, dirX: ux, dirY: uy, length: len, width: w }, nowMs, tele);
        this.host.audio.play('fighter_pass', e.x, e.y);
      } else if (ev.type === 'active') {
        // 기총 탄착: 띠를 따라 흙먼지(AS03 연출 재사용) + 예광선
        for (let k = 0; k <= 8; k++) {
          const x = sx + ux * (len * k) / 8;
          const y = sy + uy * (len * k) / 8;
          this.host.cue?.('strafe_dust', x, y);
          if (k % 2 === 0) this.tracers.push({ x1: x, y1: y - 60, x2: x + ux * 30, y2: y + uy * 30, untilMs: nowMs + 120 });
        }
        const p = this.host.player();
        const t = Math.max(0, Math.min(len, (p.x - sx) * ux + (p.y - sy) * uy));
        const r = w / 2 + combat.playerRadius;
        if ((p.x - (sx + ux * t)) ** 2 + (p.y - (sy + uy * t)) ** 2 <= r * r) this.host.hitPlayer(e.attack * (spec.damage ?? 1), e.x, e.y, cause('strafe'));
      }
    } else if (spec.type === 'barricade' && spec.barricade) {
      const pts = barricadePoints(e.x, e.y, st.tx, st.ty, spec.barricade);
      if (ev.type === 'telegraph') {
        for (const q of pts) this.telegraph({ kind: 'circle', x: q.x, y: q.y, r: Math.max(q.w, q.h) / 2 }, nowMs, tele);
        e.trigger('skill', nowMs);
      } else if (ev.type === 'active') for (const q of pts) this.host.placeBarricade?.(q.x, q.y, q.w, q.h, spec.barricade.lifeMs, spec.barricade.hp);
    } else if (spec.type === 'layMine') {
      if (ev.type === 'active' && spec.mine) {
        this.host.placeMine?.(e.x, e.y + 4, spec.mine, e.attack * (spec.damage ?? 1));
        e.trigger('attack', nowMs);
      }
    } else if (spec.type === 'aimLine') {
      const length = spec.range?.[1] ?? 400;
      const width = spec.width ?? 10;
      if (ev.type === 'telegraph') {
        // 저격 예고선: 고정 방향의 가는 붉은 선
        this.telegraph({ kind: 'line', x: e.x, y: e.y - combat.bodyOffsetY * 0.5, dirX: st.dirX, dirY: st.dirY, length, width }, nowMs, tele);
        e.trigger('attack', nowMs);
      } else if (ev.type === 'active') {
        this.host.audio.play('shot', e.x, e.y);
        const sx = e.x;
        const sy = e.y;
        this.tracers.push({ x1: sx, y1: sy - combat.bodyOffsetY * 0.5, x2: sx + st.dirX * length, y2: sy + st.dirY * length - combat.bodyOffsetY * 0.5, untilMs: nowMs + 90 });
        const p = this.host.player();
        const t = Math.max(0, Math.min(length, (p.x - sx) * st.dirX + (p.y - sy) * st.dirY));
        const r = width / 2 + combat.playerRadius;
        // 엄폐(D32): 쏜 자리와 플레이어 사이에 장애물이 있으면 막힘
        const covered = this.host.blocks?.(sx, sy, p.x, p.y) ?? false;
        if (!covered && (p.x - (sx + st.dirX * t)) ** 2 + (p.y - (sy + st.dirY * t)) ** 2 <= r * r) this.host.hitPlayer(e.attack * (spec.damage ?? 1), sx, sy, cause(spec.damageKind ?? 'aim'));
      }
    } else if (spec.type === 'fanShot') {
      const range = spec.range?.[1] ?? 260;
      const angle = spec.angleDeg ?? 60;
      if (ev.type === 'telegraph') {
        this.telegraph({ kind: 'fan', x: e.x, y: e.y, dirX: st.dirX, dirY: st.dirY, range, angleDeg: angle }, nowMs, tele);
      } else if (ev.type === 'active') {
        e.trigger('attack', nowMs);
        this.host.audio.play('shot', e.x, e.y);
        // 탄착 먼지 몇 개 + 부채꼴 안이면 피해
        const base = Math.atan2(st.dirY, st.dirX);
        for (let i = 0; i < 5; i++) {
          const a = base + ((i / 4 - 0.5) * angle * Math.PI) / 180;
          const d = range * (0.5 + 0.12 * i);
          this.host.feel.hit('strafe_hit', e.x + Math.cos(a) * d, e.y + Math.sin(a) * d, { groundY: e.y + Math.sin(a) * d });
        }
        const p = this.host.player();
        const dx = p.x - e.x;
        const dy = p.y - e.y;
        const dist = Math.hypot(dx, dy);
        const off = Math.abs(Math.atan2(st.dirX * dy - st.dirY * dx, st.dirX * dx + st.dirY * dy));
        if (dist <= range + combat.playerRadius && off <= ((angle / 2) * Math.PI) / 180) this.host.hitPlayer(e.attack * (spec.damage ?? 1), e.x, e.y, cause('fan'));
      }
    } else if (spec.type === 'opCard') {
      // 판정 성공 뒤: 플레이어 자리에 대형 착탄 예고 → 실행
      if (ev.type === 'telegraph') {
        this.telegraph({ kind: 'circle', x: st.tx, y: st.ty, r: spec.radius ?? 150 }, nowMs, tele);
        this.host.audio.play('strike_whistle', st.tx, st.ty);
      } else if (ev.type === 'active') {
        this.host.feel.hit('impact_l', st.tx, st.ty - combat.bodyOffsetY * 0.4, { groundY: st.ty });
        const p = this.host.player();
        const r = (spec.radius ?? 150) + combat.playerRadius;
        if ((p.x - st.tx) ** 2 + (p.y - st.ty) ** 2 <= r * r) this.host.hitPlayer(e.attack * (spec.damage ?? 1), st.tx, st.ty, cause('card'));
      } else if (ev.type === 'judged' && ev.result !== 'success') e.trigger('hit', nowMs);
    } else if (spec.type === 'guard') {
      if (ev.type === 'active') e.trigger('defend', nowMs);
    }
  }

  /** 매 프레임: 예고 마커·포탄·방어 고리 그리기 */
  /** 화면 밖에서 날아오는 포격(사연 퀘스트): 붉은 예고 원 + 날아오는 포탄 그림. 피해는 부른 쪽이 untilMs에 */
  incoming(x: number, y: number, r: number, fromX: number, fromY: number, nowMs: number, untilMs: number): void {
    this.threats.push({ shape: { kind: 'circle', x, y, r }, startMs: nowMs, untilMs });
    this.shells.push({ fromX, fromY, tx: x, ty: y, startMs: nowMs, untilMs });
  }

  update(nowMs: number, enemies: readonly Enemy[]): void {
    this.threats = this.threats.filter((t) => t.untilMs > nowMs);
    this.shells = this.shells.filter((s) => s.untilMs > nowMs);
    const g = this.gfx.clear();
    for (const t of this.threats) this.drawThreat(g, t, nowMs);
    const a = this.air.clear();
    this.tracers = this.tracers.filter((t) => t.untilMs > nowMs);
    for (const t of this.tracers) a.lineStyle(2, 0xfff4d0, 0.9).lineBetween(t.x1, t.y1, t.x2, t.y2);
    for (const s of this.shells) {
      const k = (nowMs - s.startMs) / Math.max(1, s.untilMs - s.startMs);
      const x = s.fromX + (s.tx - s.fromX) * k;
      const y = s.fromY + (s.ty - s.fromY) * k - Math.sin(k * Math.PI) * 110 - combat.bodyOffsetY * (1 - k);
      a.fillStyle(0x2a2622, 1).fillCircle(x, y, 2.5);
    }
    this.drawWeakPoints(nowMs, enemies);
    // 방어 자세(강철색 고리)·약점 노출(주황 깜빡임)
    for (const e of enemies) {
      // 오라 반경(정치보위요원): 옅은 붉은 원 — 이 안의 적은 강해짐
      const aura = (e.def as { aura?: { radius: number } }).aura;
      if (aura && e.alive) g.lineStyle(1, RED, 0.35).strokeEllipse(e.x, e.y, aura.radius * 2, aura.radius * 1.5);
      if (!e.alive || e.atk.index < 0) continue;
      const spec = e.attacks[e.atk.index];
      if (spec?.type !== 'guard') continue;
      if (e.atk.phase === 'active') g.lineStyle(2, GUARD, 0.9).strokeEllipse(e.x, e.y - 2, e.radius * 2.6, e.radius * 1.2);
      else if (e.atk.phase === 'recover' && Math.floor(nowMs / 120) % 2 === 0) g.lineStyle(2, WEAK, 1).strokeEllipse(e.x, e.y - 2, e.radius * 2.8, e.radius * 1.3);
    }
  }

  /**
   * 보스 작전 카드 충전(3초) = 약점: 몸이 흰·노랑으로 깜박이고 도는 조준선과 '약점!' 글자.
   * 이 동안 최대 체력의 일정 비율을 맞히면 작전이 취소된다(core/enemyAttack cancelFrac)
   */
  private drawWeakPoints(nowMs: number, enemies: readonly Enemy[]): void {
    const g = this.weakGfx.clear();
    let label: Enemy | null = null;
    for (const e of enemies) {
      const spec = e.alive && e.atk.index >= 0 ? e.attacks[e.atk.index] : undefined;
      const charging = spec?.type === 'opCard' && e.atk.phase === 'windup';
      if (!charging) {
        if (this.blinking.delete(e)) e.sprite.clearTint();
        continue;
      }
      this.blinking.add(e);
      const on = Math.floor(nowMs / 130) % 2 === 0;
      if (on) e.sprite.setTintFill(0xfff2a8);
      else e.sprite.clearTint();
      // 몸 가운데에 도는 조준선(네 모서리 꺾쇠)
      const cy = e.y - e.sprite.displayHeight * 0.32;
      const r = Math.max(26, e.radius * 1.8) * (1 + 0.08 * Math.sin(nowMs / 90));
      const rot = nowMs / 600;
      const col = on ? 0xffe14d : 0xff8040;
      for (let k = 0; k < 4; k++) {
        const a = rot + (k * Math.PI) / 2;
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        const px = e.x + ca * r;
        const py = cy + sa * r * 0.8;
        g.lineStyle(3, col, 1).lineBetween(px, py, px - ca * 10 + -sa * 7, py - sa * 8 + ca * 6).lineBetween(px, py, px - ca * 10 + sa * 7, py - sa * 8 - ca * 6);
      }
      g.lineStyle(1, col, 0.8).strokeCircle(e.x, cy, 4);
      label = e;
    }
    if (label) {
      const pulse = 1 + 0.12 * Math.abs(Math.sin(nowMs / 110));
      this.weakLabel
        .setPosition(label.x, label.y - label.sprite.displayHeight * 0.72)
        .setScale(pulse)
        .setVisible(true);
    } else this.weakLabel.setVisible(false);
  }

  private drawThreat(g: Phaser.GameObjects.Graphics, t: Threat, now: number): void {
    const left = t.untilMs - now;
    const shrinkMs = TM.shrinkFrames * FRAME_MS;
    const k = left <= shrinkMs ? Math.max(0, left / shrinkMs) : 1;
    const scale = TM.shrinkTo + (1 - TM.shrinkTo) * k;
    const bright = left <= shrinkMs;
    const pulse = bright ? 1 : 0.6 + 0.4 * Math.abs(Math.sin((now / TM.pulseMs) * Math.PI));
    const fillA = TM.fillAlpha * (bright ? 2.5 : 1);
    const lw = TM.lineWidth ?? 1;
    g.fillStyle(RED, fillA).lineStyle(bright ? lw + 1 : lw, RED, TM.lineAlpha * pulse);
    const s = t.shape;
    if (s.kind === 'circle') {
      g.fillCircle(s.x, s.y, s.r * scale).strokeCircle(s.x, s.y, s.r * scale);
      enemyMark(g, s.x, s.y, RED, TM.lineAlpha * pulse, Math.min(s.r * scale * 0.4, 10));
    } else if (s.kind === 'line') {
      const hw = (s.width / 2) * scale;
      const nx = -s.dirY * hw;
      const ny = s.dirX * hw;
      const ex = s.x + s.dirX * s.length;
      const ey = s.y + s.dirY * s.length;
      const pts = [
        { x: s.x + nx, y: s.y + ny },
        { x: ex + nx, y: ey + ny },
        { x: ex - nx, y: ey - ny },
        { x: s.x - nx, y: s.y - ny },
      ];
      g.fillPoints(pts, true).strokePoints(pts, true);
      enemyMark(g, ex - s.dirX * Math.min(12, s.length / 4), ey - s.dirY * Math.min(12, s.length / 4), RED, TM.lineAlpha * pulse);
    } else {
      const a = Math.atan2(s.dirY, s.dirX);
      const h = ((s.angleDeg / 2) * Math.PI) / 180;
      g.beginPath().moveTo(s.x, s.y).arc(s.x, s.y, s.range * scale, a - h, a + h).closePath().fillPath().strokePath();
      enemyMark(g, s.x + Math.cos(a) * s.range * scale * 0.6, s.y + Math.sin(a) * s.range * scale * 0.6, RED, TM.lineAlpha * pulse);
    }
  }
}
