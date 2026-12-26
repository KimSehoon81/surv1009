// 사연 퀘스트(2026-12-26, 사용자 요청): 전투 중 도움을 청하는 사람이 나타나고, 다가가면 사연을 듣고 수락.
// 규칙은 core/quest, 위험은 systems/questHazards, 수치·글은 data/quests.json, 화면 고정 표시는 ui/questHud.
// 완수하면 그 자리에서 성장 포인트를 저장하고(전투 쪽 reward), 실패해도 벌은 없음. 다치거나 쓰러지는 묘사 없음(PRD §1)
import * as Phaser from 'phaser';
import questsData from '../data/quests.json';
import { Depth } from '../config/depth';
import { manifest } from '../assets/manifest';
import {
  activeHazards,
  between,
  openTargets,
  pickQuest,
  placeSpots,
  pushTrail,
  startQuest,
  stepQuest,
  tierEase,
  timeLeft,
  trailPoint,
  type Point,
  type QuestDef,
  type QuestEffect,
  type QuestFile,
  type QuestGiver,
  type QuestHazardType,
  type QuestRun,
} from '../core/quest';
import { slideDir } from '../core/obstacles';
import { createRng } from '../core/rng';
import { t } from '../i18n';
import { recolor, uiText } from '../ui/text';
import { folkAnims } from './ambient';
import { QuestHazards, type HazardHooks } from './questHazards';

export const QUESTS = questsData as unknown as QuestFile;
const COLOR = Phaser.Display.Color.HexStringToColor(QUESTS.color).color;
const DONE = 0xffe14d;
const INK = 0x0a0604;
const ROPE = 0x8a6a40;
/** 따라오는 사람이 뒤처졌을 때 따라잡는 속도(px/초) */
const CATCH_UP = 270;

export interface QuestHooks extends HazardHooks {
  stage: string;
  /** 지역 단계(1~10, 적의 세기) */
  tier: number;
  player(): Point & { facing: number; moving: boolean };
  /** 사연을 낼 수 있는가(보스전·결과·레벨업 중에는 아님) */
  canOffer(): boolean;
  /** 건물에서 r px 떨어진 자리로 밀어냄(nx·ny = 벽이 미는 쪽, 0이면 막히지 않음) */
  place(x: number, y: number, r: number): Point & { nx: number; ny: number };
  /** 가장 가까운 강줄기 위의 점(half = 물의 반폭, vertical = 남북으로 흐름). 강이 없는 지역은 null */
  river(x: number, y: number): River | null;
  /** 사연을 완수한 횟수(많이 들은 것일수록 덜 나옴) */
  told(): Record<string, number>;
  runEffects(list: readonly QuestEffect[]): void;
  feel(preset: string, x: number, y: number): void;
  glare(kind: string, x: number, y: number): void;
  stamp(title: string, sub: string): void;
  /** 대사. face가 hero면 주인공 */
  say(speaker: string, text: string, face: string): void;
  slowmo(scale: number, ms: number): void;
  /** 우방군 엄호 분대가 달려와 ms 동안 함께 싸움 */
  cover(ms: number): void;
  /** 전투 시계로 delayMs 뒤 */
  schedule(delayMs: number, fn: () => void): void;
  /** 장면 바뀜: 수락·완수·실패·정리(음악과 HUD 띠) */
  onPhase(phase: 'accept' | 'complete' | 'fail' | 'end', id: string): void;
  /** 완수: 성장 포인트 저장 */
  reward(id: string, points: number): void;
}

export interface River extends Point {
  half: number;
  vertical: boolean;
}

/** 화면 밖 화살표(HUD) */
export interface QuestArrow extends Point {
  kind: 'quest' | 'fire';
  label: string;
}

/** HUD 목표 판 */
export interface QuestView {
  id: string;
  name: string;
  text: string;
  leftSec: number;
  limitSec: number;
  hazards: QuestHazardType[];
  cold: { ratio: number; warm: boolean } | null;
  /** 여러 목표 중 채운 수(하나뿐이면 null) */
  count: { done: number; total: number } | null;
  snow: boolean;
}

/** 걷는 사람: 유닛 시트(주민)나 한 장 그림(걸을 때 통통) */
class Walker {
  readonly sprite: Phaser.GameObjects.Sprite;
  x: number;
  y: number;
  private readonly anims: { walk: string; idle: string; run: string } | null = null;
  private moving = false;

  constructor(scene: Phaser.Scene, look: string, x: number, y: number) {
    const def = QUESTS.looks[look] ?? {};
    this.x = x;
    this.y = y;
    const a = def.unit ? folkAnims(scene, def.unit) : null;
    if (a) {
      this.anims = a;
      this.sprite = scene.add.sprite(x, y, '__DEFAULT').setOrigin(0.5, a.art ? 0.92 : 1).setScale(a.art ? 1 : 1.5);
      this.sprite.play(a.idle);
    } else this.sprite = scene.add.sprite(x, y, manifest.sprite(def.sprite ?? 'q_old_walk').key).setOrigin(0.5, 1);
    this.sprite.setAlpha(0);
    scene.tweens.add({ targets: this.sprite, alpha: 1, duration: 350 });
  }

  /** (tx, ty) 쪽으로 speed px/초까지 */
  walkTo(tx: number, ty: number, speed: number, dtMs: number): void {
    const dx = tx - this.x;
    const dy = ty - this.y;
    const d = Math.hypot(dx, dy);
    const step = Math.min(d, (speed * dtMs) / 1000);
    this.moving = d > 3 && step > 0.05;
    if (d > 0.5) {
      this.x += (dx / d) * step;
      this.y += (dy / d) * step;
    }
    if (this.moving && Math.abs(dx) > 2) this.sprite.setFlipX(dx < 0);
    if (!this.anims) return;
    const key = !this.moving ? this.anims.idle : speed > 90 ? this.anims.run : this.anims.walk;
    if (this.sprite.anims.currentAnim?.key !== key) this.sprite.play(key);
  }

  draw(nowMs: number, scrollY: number): void {
    const hop = this.anims || !this.moving ? 0 : Math.abs(Math.sin(nowMs / 105 + this.x * 0.02)) * 4;
    this.sprite
      .setPosition(Math.round(this.x), Math.round(this.y - hop))
      .setAngle(this.anims || !this.moving ? 0 : Math.sin(nowMs / 105) * 2.5)
      .setDepth(Depth.Unit + (this.y - scrollY) * 0.001);
  }
}

interface SpotArt {
  main: Phaser.GameObjects.Image | null;
  deco: { img: Phaser.GameObjects.Image; dx: number; dy: number }[];
  voice: Phaser.GameObjects.Text | null;
  count: Phaser.GameObjects.Text;
  folk: Walker[];
  /** 움직이는 목표가 가는 쪽 */
  dir: Point;
  /** 장애물 밖으로 자리를 다시 잡았는가(가까이 가서 건물이 생긴 뒤) */
  settled: boolean;
  done: boolean;
}

interface Live {
  id: string;
  def: QuestDef;
  giver: QuestGiver;
  phase: 'offer' | 'active' | 'after';
  won: boolean;
  /** 제안이 끝나는 시각 / 정리하는 시각 */
  untilMs: number;
  spots: Record<string, Point>;
  run: QuestRun | null;
  haz: QuestHazards | null;
  img: Phaser.GameObjects.Image;
  mark: Phaser.GameObjects.Image;
  label: Phaser.GameObjects.Text;
  art: Map<string, SpotArt>;
  /** 서 있는 소품(깊이 정렬) */
  props: Phaser.GameObjects.Image[];
  decals: Phaser.GameObjects.GameObject[];
  followers: Walker[];
  /** 이동을 늦추는 사람 수(물건으로 센 사람은 빼고) */
  joined: number;
  item: Phaser.GameObjects.Image | null;
  trail: Point[];
  ring: Phaser.GameObjects.Graphics;
  lines: Phaser.GameObjects.Graphics;
  /** 강을 건너는 다리 */
  bridge: { at: River; gfx: Phaser.GameObjects.Graphics } | null;
  /** 목표를 놓는 기준 방향(다리 건너편, 없으면 아무 방향) */
  base?: number;
  wireDirty: boolean;
  beepAt: number;
}

/** 사람과 목표가 건물에서 떨어지는 거리: 건물 그림 뒤에 가려지지 않을 만큼 */
const ROOM = 56;

/** 다리: 폭, 양쪽 둑으로 걸치는 길이, 사람이 서는 자리(물가에서 떨어진 거리), 다리에서 옆으로 비킨 거리 */
const BRIDGE = { width: 52, bank: 22, stand: 78, aside: 30 };

/** 강가 다리 앞(플레이어가 있는 쪽 둑)과 건너편 방향 */
function bridgehead(r: River, p: Point, side: number): { at: Point; base: number } {
  const n = (r.vertical ? r.x - p.x : r.y - p.y) < 0 ? -1 : 1;
  const back = -n * (r.half + BRIDGE.stand);
  const off = side * BRIDGE.aside;
  return r.vertical ? { at: { x: r.x + back, y: r.y + off }, base: n > 0 ? 0 : Math.PI } : { at: { x: r.x + off, y: r.y + back }, base: (n * Math.PI) / 2 };
}

const PLANKS = [0x8a6438, 0x7a5630, 0x957044, 0x6e4c2a, 0x84603a];

/** 나무다리(위에서 본 널다리, 2px 도트): 그늘·널빤지·난간·기둥. broken이면 가운데가 끊기고 조각이 물에 뜸 */
function drawBridge(g: Phaser.GameObjects.Graphics, r: River, broken: boolean): void {
  g.clear();
  const x0 = Math.round(r.x / 2) * 2;
  const y0 = Math.round(r.y / 2) * 2;
  const W = BRIDGE.width;
  const L = Math.round((r.half + BRIDGE.bank) / 6) * 12;
  // u = 폭 방향, v = 강을 가로지르는 방향
  const box = (u: number, v: number, du: number, dv: number, c: number, a = 1) => {
    g.fillStyle(c, a);
    if (r.vertical) g.fillRect(x0 + v, y0 + u, dv, du);
    else g.fillRect(x0 + u, y0 + v, du, dv);
  };
  const gap = broken ? Math.max(12, r.half) : 0;
  const cut = (v: number) => broken && Math.abs(v + 3) < gap;
  if (!broken) box(-W / 2 + 4, -L / 2 + 6, W, L, 0x000000, 0.3);
  for (let i = 0, v = -L / 2; v < L / 2; i++, v += 6) {
    if (cut(v)) continue;
    // 끊긴 끝은 들쭉날쭉
    const jag = broken && Math.abs(v + 3) < gap + 12 ? 6 + ((i * 7) % 5) * 4 : 0;
    const c = PLANKS[(i * 3 + 1) % PLANKS.length] ?? 0x7a5630;
    const lean = i % 4 === 2 ? 2 : 0;
    box(-W / 2 - lean + (i % 2 === 0 ? jag : 0), v, W + lean - jag, 6, 0x2a1b0e);
    box(-W / 2 - lean + (i % 2 === 0 ? jag : 0), v, W + lean - jag, 4, c);
    box(-W / 2 - lean + (i % 2 === 0 ? jag : 0), v, W + lean - jag, 1, 0xb48a56, 0.5);
  }
  for (const s of [-1, 1]) {
    const u = s * (W / 2) - 2;
    for (let v = -L / 2; v < L / 2; v += 6) {
      if (cut(v)) continue;
      box(u, v, 4, 6, 0x4a3018);
      box(u, v, 2, 6, 0x9a7040);
    }
    for (const v of [-L / 2, L / 2 - 8, ...(broken ? [] : [-4])]) {
      box(u - 2, v, 8, 8, 0x2a1b0e);
      box(u, v + 1, 4, 5, 0xa87c48);
    }
  }
  if (!broken) return;
  for (const [u, v, du, dv] of [
    [-20, -6, 14, 4],
    [6, 2, 18, 4],
    [-8, 8, 10, 4],
    [18, -10, 8, 4],
  ] as const) {
    box(u, v, du, dv, 0x2a1b0e, 0.9);
    box(u, v, du, 2, 0x84603a);
  }
}

/** 발자국 길 바닥: 가운데가 짙고 가장자리로 흩어지는 가루눈(2px 도트) 몇 가지를 번갈아 이어 깖 */
const DUSTS = 4;
const dustKey = (i: number): string => `quest_dust_${i}`;

function ensureDust(scene: Phaser.Scene): void {
  const W = 52;
  const H = 34;
  for (let i = 0; i < DUSTS; i++) {
    if (scene.textures.exists(dustKey(i))) continue;
    const tex = scene.textures.createCanvas(dustKey(i), W, H);
    if (!tex) continue;
    const ctx = tex.getContext();
    const rng = createRng(`dust${i}`);
    for (let y = 0; y < H; y += 2) {
      for (let x = 0; x < W; x += 2) {
        const r = Math.hypot((x + 1 - W / 2) / (W / 2), (y + 1 - H / 2) / (H / 2));
        if (rng.next() > 0.62 * (1 - r ** 1.4)) continue;
        ctx.fillStyle = r < 0.45 ? '#e9f0f8' : rng.next() < 0.5 ? '#cddae9' : '#aebfd4';
        ctx.fillRect(x, y, 2, 2);
      }
    }
    tex.refresh();
  }
}

export class QuestSystem {
  private readonly at: { fromSec: number; bySec: number }[];
  private used: string[] = [];
  private cur: Live | null = null;
  /** 이번 판에 완수한 사연 */
  completed: string[] = [];

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly h: QuestHooks,
    /** 이 사연을 곧바로(?quest=Q01 시험용) */
    only: string | null = null,
  ) {
    this.at = QUESTS.atSec.map((r) => {
      const s = between(h.rng, r);
      return { fromSec: s, bySec: (r[1] ?? s) + 45 };
    });
    if (only && QUESTS.quests[only]) this.forced = only;
  }

  private forced: string | null = null;

  /** 사연을 진행하는 중(음악·이동 배율·목표 판) */
  get active(): boolean {
    return this.cur?.phase === 'active';
  }

  /** 도움을 청하는 사람이 있거나 진행하는 중(고지가 새로 나오지 않게) */
  get busy(): boolean {
    return this.cur !== null && this.cur.phase !== 'after';
  }

  /** 지금 나와 있는 사연(테스트·디버그) */
  get current(): { id: string; phase: string; run: QuestRun | null; spots: Record<string, Point>; path: Point[]; mines: number } | null {
    const q = this.cur;
    return q ? { id: q.id, phase: q.phase, run: q.run, spots: q.spots, path: q.haz?.path ?? [], mines: q.haz?.mineCount ?? 0 } : null;
  }

  /** 든 물건·데리고 가는 사람·언 몸·유빙이 정하는 이동 배율 */
  get speedMul(): number {
    const q = this.cur;
    if (!q || q.phase !== 'active') return 1;
    const it = q.run?.carrying ? QUESTS.items[q.run.carrying] : undefined;
    return (it?.speed ?? 1) * QUESTS.joinSpeed ** q.joined * (q.haz?.speedMul ?? 1);
  }

  /** 평소 적이 나오는 빠르기 배율: 사연을 푸는 동안은 사연의 증원이 대신 옴 */
  get spawnMul(): number {
    return this.active ? (this.cur?.def.calm ?? QUESTS.calm) * tierEase(this.h.tier, QUESTS.ease) : 1;
  }

  /** 질주를 막는 물건의 이름(없으면 null) */
  get sprintLock(): string | null {
    const id = this.active ? this.cur?.run?.carrying : null;
    const it = id ? QUESTS.items[id] : undefined;
    return it && !it.sprint ? it.name : null;
  }

  arrows(): QuestArrow[] {
    const q = this.cur;
    if (!q) return [];
    const gp = q.spots.giver;
    if (q.phase === 'offer') return gp ? [{ ...gp, kind: 'quest', label: t('hud.poi.quest') }] : [];
    if (q.phase !== 'active' || !q.run) return [];
    const p = this.h.player();
    const far = (a: Point, name: string) => t('battle.quest.far', { name, m: Math.max(1, Math.round(Math.hypot(a.x - p.x, a.y - p.y) / 10)) });
    const out: QuestArrow[] = openTargets(q.def, q.run).flatMap((id) => {
      const s = q.spots[id];
      return s ? [{ ...s, kind: 'quest' as const, label: far(s, id === 'giver' ? q.giver.short : (q.def.spots[id]?.label ?? '')) }] : [];
    });
    // 몸이 식으면 가까운 모닥불도
    const haz = q.haz;
    if (haz?.cold && haz.cold.ratio < 0.6 && !haz.cold.warm) {
      const f = [...haz.warmSpots].sort((a, b) => Math.hypot(a.x - p.x, a.y - p.y) - Math.hypot(b.x - p.x, b.y - p.y))[0];
      if (f && !out.some((o) => Math.hypot(o.x - f.x, o.y - f.y) < 4)) out.push({ ...f, kind: 'fire', label: far(f, t('battle.quest.fire')) });
    }
    return out;
  }

  view(nowMs: number): QuestView | null {
    const q = this.cur;
    if (!q || q.phase !== 'active' || !q.run) return null;
    const st = q.def.steps[q.run.step];
    return {
      id: q.id,
      name: q.def.name,
      text: st?.text ?? '',
      leftSec: timeLeft(q.def, q.run, nowMs),
      limitSec: q.def.limitSec,
      hazards: [...new Set(activeHazards(q.def, q.run.step).map((x) => x.type))],
      cold: q.haz?.cold ?? null,
      count: st && st.at.length > 1 ? { done: q.run.done.filter(Boolean).length, total: st.at.length } : null,
      snow: q.def.snow === true,
    };
  }

  /** 소품이 가리면 안 되는 자리: 사연을 들려주는 사람과 지금 목표들 */
  get clearings(): Point[] {
    const q = this.cur;
    if (!q) return [];
    const ids = q.phase === 'active' && q.run ? openTargets(q.def, q.run) : [];
    return ['giver', ...ids].flatMap((id) => q.spots[id] ?? []);
  }

  /** 전장의 폭발이 지뢰를 건드림 */
  blast(x: number, y: number, r: number, nowMs: number): void {
    if (r > 0) this.cur?.haz?.trip(x, y, r, nowMs + 160);
  }

  update(nowMs: number, dtMs: number): void {
    const sec = nowMs / 1000;
    const due = this.at[0];
    if (this.forced && sec >= 3 && !this.cur) {
      const id = this.forced;
      this.forced = null;
      this.offer(nowMs, id);
    } else if (due && sec >= due.fromSec && !this.cur) {
      if (this.h.canOffer()) {
        this.at.shift();
        this.offer(nowMs);
      } else if (sec > due.bySec) this.at.shift();
    }
    const q = this.cur;
    if (!q) return;
    if (q.phase === 'offer') this.offerTick(q, nowMs);
    else if (q.phase === 'active') this.activeTick(q, nowMs, dtMs);
    else if (nowMs >= q.untilMs) {
      this.clear(q);
      return;
    }
    this.moveFolk(q, nowMs, dtMs);
    this.draw(q, nowMs);
  }

  /** 도움을 청하는 사람을 세움(id를 주면 그 사연 — 디버그·테스트) */
  offer(nowMs: number, id: string | null = pickQuest(QUESTS.stages, this.h.stage, this.h.rng, this.used, this.h.told())): boolean {
    const def = id ? QUESTS.quests[id] : undefined;
    const giver = def ? QUESTS.givers[def.giver] : undefined;
    if (!id || !def || !giver) return false;
    if (this.cur) this.clear(this.cur);
    this.used.push(id);
    const p = this.h.player();
    // 화면 왼쪽이나 오른쪽(위 HUD 줄·아래 손패에 가리지 않는 높이)
    const side = this.h.rng.next() < 0.5 ? -1 : 1;
    const rise = between(this.h.rng, QUESTS.giverRise);
    const d = between(this.h.rng, QUESTS.giverDistance);
    const want = { x: p.x + side * Math.sqrt(d * d - rise * rise), y: p.y + rise };
    const river = def.bridge ? this.h.river(want.x, want.y) : null;
    const start = river ? bridgehead(river, p, side) : { at: want, base: undefined };
    const at = this.h.place(start.at.x, start.at.y, ROOM);
    const s = this.scene;
    const decals: Phaser.GameObjects.GameObject[] = [];
    if (def.snow) decals.push(this.snow(at.x, at.y + 6, 5, 60));
    const img = this.picture(giver.wait, at.x, at.y);
    const mark = this.picture('q_mark', at.x, at.y - img.height - 6).setDepth(Depth.DamageText - 1);
    const label = s.add
      .text(at.x, at.y + 6, t('battle.quest.offerLabel', { name: giver.name }), { ...uiText(12, QUESTS.color), stroke: '#0a0604', strokeThickness: 3 })
      .setOrigin(0.5, 0)
      .setDepth(Depth.DamageText - 1);
    const props = giver.deco.map(([n, dx, dy]) => this.picture(n, at.x + dx, at.y + dy));
    this.cur = {
      id,
      def,
      giver,
      phase: 'offer',
      won: false,
      untilMs: nowMs + QUESTS.offerMs,
      spots: { giver: { x: at.x, y: at.y } },
      run: null,
      haz: null,
      img,
      mark,
      label,
      art: new Map(),
      props,
      decals,
      followers: [],
      joined: 0,
      item: null,
      trail: [],
      ring: s.add.graphics().setDepth(Depth.Decal + 4),
      lines: s.add.graphics().setDepth(Depth.Decal + 3),
      bridge: river ? { at: river, gfx: s.add.graphics().setDepth(Depth.Decal + 2) } : null,
      base: start.base,
      wireDirty: false,
      beepAt: 0,
    };
    if (this.cur.bridge) drawBridge(this.cur.bridge.gfx, this.cur.bridge.at, false);
    this.h.toast(t('battle.quest.offer', { name: giver.name, n: QUESTS.points }), QUESTS.color);
    this.h.audio('quest_call', at.x, at.y);
    this.h.tip('questOffer');
    return true;
  }

  private offerTick(q: Live, now: number): void {
    const g = q.spots.giver as Point;
    const p = this.h.player();
    if (Math.hypot(p.x - g.x, p.y - g.y) <= QUESTS.contactRadius) this.accept(q, now);
    else if (now >= q.untilMs) {
      this.h.toast(t('battle.quest.left', { name: q.giver.name }), '#b0a890');
      this.clear(q);
    }
  }

  private accept(q: Live, now: number): void {
    const gp = q.spots.giver as Point;
    const spots = placeSpots(q.def, gp, this.h.rng, QUESTS.squash, { base: q.base, water: (p) => this.h.river(p.x, p.y) });
    for (const [id, p] of Object.entries(spots)) {
      if (id === 'giver') continue;
      const at = this.h.place(p.x, p.y, ROOM);
      spots[id] = { x: at.x, y: at.y };
    }
    q.spots = spots;
    q.phase = 'active';
    q.run = startQuest(q.id, q.def, now);
    q.haz = new QuestHazards(this.scene, QUESTS.hazard, this.h);
    q.haz.start(q.def, spots);
    q.mark.setVisible(false);
    q.wireDirty = true;
    for (const id of Object.keys(q.def.spots)) q.art.set(id, this.buildSpot(q, id));
    this.footprints(q);
    this.h.slowmo(QUESTS.slowmo.scale, QUESTS.slowmo.ms);
    this.h.audio('quest_start');
    this.lines(q, 'accept');
    if (q.def.cover) this.h.cover(q.def.cover);
    this.h.onPhase('accept', q.id);
  }

  private buildSpot(q: Live, id: string): SpotArt {
    const s = q.def.spots[id];
    const p = q.spots[id] as Point;
    const gp = q.spots.giver as Point;
    const len = Math.hypot(p.x - gp.x, p.y - gp.y) || 1;
    const dir = { x: (p.x - gp.x) / len, y: (p.y - gp.y) / len };
    // 눈 자락은 물가만 빼고(강물이 보이게)
    if (q.def.snow && !s?.water) q.decals.push(this.snow(p.x, p.y + 6, 7, 76));
    const deco = (s?.deco ?? []).map(([n, dx, dy]) => ({ img: this.picture(n, p.x + dx, p.y + dy), dx, dy }));
    q.props.push(...deco.map((d) => d.img));
    const main = s?.sprite ? this.picture(s.sprite, p.x, p.y) : null;
    if (main) q.props.push(main);
    const top = (main?.height ?? 58) + 8;
    const text = (msg: string, size: number, color: string) =>
      this.scene.add
        .text(p.x, p.y - top, msg, { ...uiText(size, color), stroke: '#0a0604', strokeThickness: 4 })
        .setOrigin(0.5, 1)
        .setDepth(Depth.DamageText - 1);
    const n = s?.join?.length ?? 0;
    const folk = (s?.join ?? []).map((look, i) => new Walker(this.scene, look, p.x + dir.x * (i - (n - 1) / 2) * 38, p.y + dir.y * (i - (n - 1) / 2) * 38));
    return { main, deco, voice: s?.voice ? text(s.voice, 13, '#ffe9d0') : null, count: text('', 14, QUESTS.color), folk, dir, settled: false, done: false };
  }

  private activeTick(q: Live, now: number, dt: number): void {
    const p = this.h.player();
    // 움직이는 목표(끌려가는 행렬), 건물이 생긴 뒤 자리 다시 잡기
    for (const [id, a] of q.art) {
      const def = q.def.spots[id];
      const s = q.spots[id] as Point;
      if (def?.move && !a.done) {
        const step = (def.move * dt) / 1000;
        let at = this.h.place(s.x + a.dir.x * step, s.y + a.dir.y * step, ROOM);
        if (at.nx !== 0 || at.ny !== 0) {
          // 건물에 막히면 벽을 따라 비켜 감
          const d = slideDir(a.dir.x, a.dir.y, at.nx, at.ny, a.dir.x, a.dir.y);
          at = this.h.place(at.x + d.x * step, at.y + d.y * step, ROOM);
        }
        s.x = at.x;
        s.y = at.y;
      } else if (!a.settled && Math.abs(s.x - p.x) < 660 && Math.abs(s.y - p.y) < 440) {
        a.settled = true;
        const at = this.h.place(s.x, s.y, ROOM);
        if (at.x !== s.x || at.y !== s.y) this.shift(q, id, at);
      }
    }
    q.trail = pushTrail(q.trail, p, QUESTS.follow.gap, QUESTS.follow.max);
    q.haz?.update(q.def, q.run?.step ?? 0, q.spots, now, dt);
    if (!q.run) return;
    const inside = (id: string, r: number) => {
      const s = q.spots[id];
      return s !== undefined && Math.hypot(p.x - s.x, p.y - s.y) <= r;
    };
    const st = q.def.steps[q.run.step];
    const res = stepQuest(q.def, q.run, inside, dt, now, QUESTS.decayMul);
    q.run = res.run;
    for (const e of res.events) {
      if (e.type === 'target') this.targetDone(q, st?.at[e.index] ?? '', Boolean(st?.take));
      else if (e.type === 'take') this.take(q, e.item);
      else if (e.type === 'give') this.give(q);
      else if (e.type === 'step') {
        this.h.audio('select');
        if (st?.cover) this.h.cover(st.cover);
      }
      else if (e.type === 'complete') this.finish(q, true, now);
      else if (e.type === 'fail') this.finish(q, false, now);
    }
    // 끝 몇 초: 초마다 삐
    const left = timeLeft(q.def, q.run, now);
    if (q.phase === 'active' && left <= QUESTS.beepSec && now >= q.beepAt) {
      q.beepAt = now + (left <= 4 ? 500 : 1000);
      this.h.audio('timer_beep');
    }
  }

  /** 지점을 옮김(건물 안이었을 때) */
  private shift(q: Live, id: string, at: Point): void {
    const a = q.art.get(id);
    const s = q.spots[id];
    if (!a || !s) return;
    s.x = at.x;
    s.y = at.y;
    a.main?.setPosition(Math.round(at.x), Math.round(at.y));
    for (const d of a.deco) d.img.setPosition(Math.round(at.x + d.dx), Math.round(at.y + d.dy));
    q.wireDirty = true;
  }

  private targetDone(q: Live, id: string, withItem: boolean): void {
    const a = q.art.get(id);
    const s = q.spots[id];
    if (!s) return;
    if (id !== 'giver') this.h.feel('quest_step', s.x, s.y - 16);
    if (!a) return;
    a.done = true;
    a.count.setVisible(false);
    a.voice?.setVisible(false);
    const def = q.def.spots[id];
    if (def?.doneSprite && a.main) a.main.setTexture(manifest.sprite(def.doneSprite).key);
    if (def?.hideDeco) for (const d of a.deco) d.img.setVisible(false);
    q.wireDirty = true;
    if (a.folk.length > 0) {
      q.followers.push(...a.folk);
      if (!withItem) {
        q.joined += a.folk.length;
        if (q.joined === a.folk.length) this.lines(q, 'take');
        this.h.toast(t('battle.quest.join', { name: def?.label ?? '' }), QUESTS.color);
      }
    }
  }

  private take(q: Live, id: string): void {
    const it = QUESTS.items[id];
    if (!it) return;
    if (it.show !== 'follow') {
      q.item?.destroy();
      q.item = this.picture(it.sprite, 0, 0);
    }
    this.h.toast(t(it.sprint ? 'battle.quest.take' : 'battle.quest.takeSlow', { name: it.name }), QUESTS.color);
    this.lines(q, 'take');
  }

  /** 든 물건을 건넴: 사연 상대(또는 그 지점) 쪽으로 날아가 사라짐 */
  private give(q: Live): void {
    const img = q.item;
    q.item = null;
    if (!img) return;
    const p = this.h.player();
    const to = Object.values(q.spots).reduce((b, s) => (Math.hypot(s.x - p.x, s.y - p.y) < Math.hypot(b.x - p.x, b.y - p.y) ? s : b), q.spots.giver as Point);
    this.scene.tweens.add({ targets: img, x: to.x, y: to.y - 18, duration: 260, ease: 'Quad.Out' });
    this.scene.tweens.add({ targets: img, alpha: 0, delay: 260, duration: 200, onComplete: () => img.destroy() });
  }

  private finish(q: Live, won: boolean, now: number): void {
    q.phase = 'after';
    q.won = won;
    q.untilMs = now + QUESTS.keepMs + (won ? 1500 : 0);
    q.haz?.destroy();
    q.haz = null;
    for (const a of q.art.values()) {
      a.count.setVisible(false);
      a.voice?.setVisible(false);
    }
    const p = this.h.player();
    if (!won) {
      q.item?.destroy();
      q.item = null;
      this.h.audio('quest_fail');
      this.h.toast(t('battle.quest.fail', { name: q.def.name }), '#b0a890');
      this.lines(q, 'fail');
      this.h.onPhase('fail', q.id);
      return;
    }
    this.completed.push(q.id);
    q.img.setTexture(manifest.sprite(q.giver.done).key);
    this.h.feel('quest_done', p.x, p.y - 28);
    this.h.glare('quest', p.x, p.y - 28);
    this.h.audio('quest_done');
    this.h.stamp(t('battle.quest.done'), t('battle.quest.doneSub', { n: QUESTS.points }));
    this.lines(q, 'done');
    this.h.reward(q.id, QUESTS.points);
    this.h.runEffects(q.def.reward ?? []);
    this.strike(q);
    this.h.onPhase('complete', q.id);
  }

  /** 완수 뒤 아군 포격: 둘레에 고르게(가운데는 비움) */
  private strike(q: Live): void {
    const st = q.def.strike;
    if (!st) return;
    const c = st.at === 'player' ? this.h.player() : st.at === 'bridge' ? q.bridge?.at : q.spots[st.at];
    if (!c) return;
    const at = { x: c.x, y: c.y };
    const after = st.delayMs ?? 700;
    for (let i = 0; i < st.shells; i++) {
      const a = (i / st.shells) * Math.PI * 2 * 2.4;
      const r = st.radius * (0.35 + 0.65 * ((i * 0.618) % 1));
      this.h.schedule(after + i * 150, () => this.h.explode(at.x + Math.cos(a) * r, at.y + Math.sin(a) * r * 0.75, st.blast ?? 92, st.mult));
    }
    // 모두 건넌 뒤 다리를 끊음
    const b = st.at === 'bridge' ? q.bridge : null;
    if (b) this.h.schedule(after + 120, () => b.gfx.active && drawBridge(b.gfx, b.at, true));
  }

  /** 다리 위인가(물을 건너도 느려지지 않음) */
  onBridge(x: number, y: number): boolean {
    const b = this.cur?.bridge?.at;
    if (!b) return false;
    const [across, along] = b.vertical ? [y - b.y, x - b.x] : [x - b.x, y - b.y];
    return Math.abs(across) <= BRIDGE.width / 2 && Math.abs(along) <= b.half + BRIDGE.bank;
  }

  private lines(q: Live, when: 'accept' | 'take' | 'done' | 'fail'): void {
    for (const [face, text] of q.def.lines[when] ?? []) this.h.say(face === 'hero' ? '' : q.giver.name, text, face);
  }

  /** 따라오는 사람·서 있는 사람의 걸음 */
  private moveFolk(q: Live, now: number, dt: number): void {
    const p = this.h.player();
    const scrollY = this.scene.cameras.main.scrollY;
    const g = q.spots.giver as Point;
    q.followers.forEach((w, i) => {
      if (q.phase === 'after') {
        // 완수: 사연을 들려준 사람 곁으로 모여듦 / 실패: 그 자리에서 배웅
        if (q.won) w.walkTo(g.x + (i % 2 === 0 ? 1 : -1) * (40 + 16 * i), g.y + 10 + 8 * (i % 3), 110, dt);
        else w.walkTo(w.x, w.y, 0, dt);
      } else {
        const at = trailPoint(p, q.trail, QUESTS.follow.first + QUESTS.follow.spacing * i);
        const d = Math.hypot(at.x - w.x, at.y - w.y);
        w.walkTo(at.x, at.y, Math.min(CATCH_UP, 40 + d * 5), dt);
      }
      w.draw(now, scrollY);
    });
    for (const [id, a] of q.art) {
      if (a.done) continue;
      const s = q.spots[id] as Point;
      const n = a.folk.length;
      const move = q.phase === 'active' ? (q.def.spots[id]?.move ?? 0) : 0;
      a.folk.forEach((w, i) => {
        const k = (i - (n - 1) / 2) * 38;
        w.walkTo(s.x + a.dir.x * k, s.y + a.dir.y * k, move > 0 ? move * 1.5 : 60, dt);
        w.draw(now, scrollY);
      });
    }
  }

  private draw(q: Live, now: number): void {
    const p = this.h.player();
    const scrollY = this.scene.cameras.main.scrollY;
    const g = q.ring.clear();
    const gp = q.spots.giver as Point;
    const depth = (o: Phaser.GameObjects.Image) => o.setDepth(Depth.Unit + (o.y - scrollY) * 0.001);
    // 숨쉬듯 살짝 들썩
    depth(q.img.setScale(1, 1 + 0.018 * Math.sin(now / 420)));
    for (const o of q.props) depth(o);
    const shadow = (x: number, y: number, w: number) => g.fillStyle(0x000000, 0.26).fillEllipse(x, y, w, w * 0.32);
    shadow(gp.x, gp.y, 34);
    for (const w of q.followers) shadow(w.x, w.y, 30);
    for (const a of q.art.values()) if (!a.done) for (const w of a.folk) shadow(w.x, w.y, 30);
    const top = gp.y - q.img.height;
    if (q.phase === 'offer') {
      const pulse = 0.5 + 0.5 * Math.sin(now / 220);
      g.fillStyle(COLOR, 0.1 + 0.08 * pulse).fillCircle(gp.x, gp.y, QUESTS.contactRadius);
      this.dashes(g, gp, QUESTS.contactRadius + 3 * pulse, COLOR, now, 12);
      q.mark.setPosition(Math.round(gp.x), Math.round(top - 8 - 5 * pulse)).setScale(1.5);
      // 떠나기 전 10초는 깜박
      q.label.setVisible(q.untilMs - now > 10000 || Math.floor(now / 250) % 2 === 0);
      return;
    }
    q.label.setVisible(false);
    if (q.phase === 'after') {
      q.mark.setVisible(false);
      return;
    }
    const run = q.run;
    const st = run ? q.def.steps[run.step] : undefined;
    if (!run || !st) return;
    st.at.forEach((id, i) => {
      if (run.done[i]) return;
      const s = q.spots[id];
      if (!s) return;
      const k = st.hold > 0 ? Math.min(1, (run.progress[i] ?? 0) / st.hold) : 0;
      const inn = Math.hypot(p.x - s.x, p.y - s.y) <= st.radius;
      const color = inn ? DONE : COLOR;
      const pulse = 0.5 + 0.5 * Math.sin(now / 240);
      g.fillStyle(color, 0.1 + 0.06 * pulse).fillCircle(s.x, s.y, st.radius);
      this.dashes(g, s, st.radius, color, now, Math.max(14, Math.round(st.radius / 3)));
      if (k > 0) {
        for (const [w, c, al] of [[6, INK, 0.6], [4, DONE, 1]] as const) {
          g.lineStyle(w, c, al).beginPath();
          g.arc(s.x, s.y, st.radius - 6, -Math.PI / 2, -Math.PI / 2 + k * Math.PI * 2);
          g.strokePath();
        }
      }
      const a = q.art.get(id);
      const h = a?.main?.height ?? (id === 'giver' ? q.img.height : 58);
      // 목표 위 화살표(위아래로)
      const ay = Math.round(s.y - h - 14 - 5 * pulse);
      g.fillStyle(INK, 0.8).fillTriangle(s.x - 10, ay - 13, s.x + 10, ay - 13, s.x, ay + 3);
      g.fillStyle(color, 1).fillTriangle(s.x - 7, ay - 11, s.x + 7, ay - 11, s.x, ay);
      if (!a) return;
      const y = Math.round(s.y - h - 30);
      const left = Math.max(0, (st.hold - (run.progress[i] ?? 0)) / 1000);
      const holding = st.hold > 0 && (inn || k > 0);
      recolor(a.count, inn ? '#ffe14d' : QUESTS.color).setVisible(holding).setPosition(Math.round(s.x), y).setText(t('battle.quest.hold', { sec: left.toFixed(1) }));
      const beat = (now % 1500) / 1500;
      a.voice?.setVisible(!holding).setPosition(Math.round(s.x), y - Math.round(6 * beat)).setAlpha(beat < 0.75 ? 1 : 1 - (beat - 0.75) * 3.2);
    });
    // 돌아갈 곳: 사람 머리 위 '?'
    const back = st.at.includes('giver');
    q.mark.setVisible(back);
    if (back) q.mark.setTexture(manifest.sprite('q_mark_ret').key).setPosition(Math.round(gp.x), Math.round(top - 34)).setScale(1.4);
    this.drawRope(q, g);
    if (q.wireDirty) this.drawWire(q);
    // 든 물건
    if (q.item) {
      const it = run.carrying ? QUESTS.items[run.carrying] : undefined;
      const bob = p.moving ? Math.abs(Math.sin(now / 110)) * 2 : 0;
      const onBack = it?.show === 'back';
      q.item
        .setPosition(Math.round(p.x + (onBack ? -12 : 8) * p.facing), Math.round(p.y - (onBack ? 20 : 14) - bob))
        .setFlipX(p.facing < 0)
        .setDepth(onBack ? Depth.Player - 0.5 : Depth.Player + 1);
    }
  }

  private dashes(g: Phaser.GameObjects.Graphics, c: Point, r: number, color: number, now: number, n: number): void {
    const spin = now / 1600;
    g.lineStyle(2, color, 0.85);
    for (let i = 0; i < n; i++) {
      const a = spin + (i / n) * Math.PI * 2;
      g.beginPath();
      g.arc(c.x, c.y, r, a, a + Math.PI / n);
      g.strokePath();
    }
  }

  /** 끌려가는 행렬을 잇는 밧줄(풀려나기 전까지) */
  private drawRope(q: Live, g: Phaser.GameObjects.Graphics): void {
    for (const [id, a] of q.art) {
      if (a.done || !q.def.spots[id]?.rope) continue;
      for (let i = 1; i < a.folk.length; i++) {
        const [u, v] = [a.folk[i - 1] as Walker, a.folk[i] as Walker];
        const mx = (u.x + v.x) / 2;
        const my = (u.y + v.y) / 2 - 16;
        for (const [w, c] of [[4, INK], [2, ROPE]] as const) g.lineStyle(w, c, 1).lineBetween(u.x, u.y - 22, mx, my).lineBetween(mx, my, v.x, v.y - 22);
      }
    }
  }

  /** 전화선: 고친 구간은 팽팽한 선, 끊긴 구간은 토막 */
  private drawWire(q: Live): void {
    q.wireDirty = false;
    const ids = q.def.wire;
    const g = q.lines.clear();
    if (!ids) return;
    const ok = (id: string) => id === 'giver' || q.art.get(id)?.done === true;
    for (let i = 1; i < ids.length; i++) {
      const a = q.spots[ids[i - 1] as string];
      const b = q.spots[ids[i] as string];
      if (!a || !b) continue;
      const whole = ok(ids[i - 1] as string) && ok(ids[i] as string);
      const n = Math.max(6, Math.round(Math.hypot(b.x - a.x, b.y - a.y) / 26));
      const at = (k: number) => ({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n + Math.sin((k / n) * Math.PI * 5) * 5 });
      for (let k = 0; k < n; k++) {
        if (!whole && k % 3 === 2) continue;
        const u = at(k);
        const v = at(k + 1);
        g.lineStyle(whole ? 4 : 3, INK, whole ? 0.7 : 0.4).lineBetween(u.x, u.y, v.x, v.y);
        g.lineStyle(whole ? 2 : 1, whole ? 0xd8b060 : 0x8a7a60, whole ? 1 : 0.8).lineBetween(u.x, u.y, v.x, v.y);
      }
    }
  }

  /** 발자국 길: 눈길 위에 길을 따라 발자국 */
  private footprints(q: Live): void {
    const path = q.haz?.path ?? [];
    if (path.length < 2) return;
    ensureDust(this.scene);
    let odd = 1;
    let carry = 20;
    let dust = 0;
    let n = 0;
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1] as Point;
      const b = path[i] as Point;
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      const ang = Math.atan2(b.y - a.y, b.x - a.x);
      for (; dust < len; dust += 13) {
        const img = this.scene.add.image(Math.round(a.x + ((b.x - a.x) * dust) / len), Math.round(a.y + ((b.y - a.y) * dust) / len), dustKey(n++ % DUSTS)).setDepth(Depth.Decal + 1).setAlpha(0);
        this.scene.tweens.add({ targets: img, alpha: 0.85, duration: 500 });
        q.decals.push(img);
      }
      dust -= len;
      for (; carry < len; carry += 27) {
        const x = a.x + ((b.x - a.x) * carry) / len - Math.sin(ang) * 4 * odd;
        const y = a.y + ((b.y - a.y) * carry) / len + Math.cos(ang) * 4 * odd;
        odd = -odd;
        const st = this.picture('q_steps', x, y).setOrigin(0.5).setDepth(Depth.Decal + 2).setRotation(ang + Math.PI / 2);
        q.decals.push(st);
      }
      carry -= len;
    }
  }

  /** 눈 자락: 눈 데칼 여러 장(한 덩어리로 다룸) */
  private snow(x: number, y: number, n: number, spread: number): Phaser.GameObjects.Container {
    const c = this.scene.add.container(x, y).setDepth(Depth.Decal + 1).setAlpha(0);
    for (let i = 0; i < n; i++) {
      const a = i * 2.4;
      const r = i === 0 ? 0 : spread * Math.sqrt(i / n);
      c.add(this.scene.add.image(Math.round(Math.cos(a) * r), Math.round(Math.sin(a) * r * 0.5), manifest.sprite(i % 2 === 0 ? 'decal_snow_l' : 'decal_snow_s').key));
    }
    this.scene.tweens.add({ targets: c, alpha: 0.95, duration: 500 });
    return c;
  }

  private picture(name: string, x: number, y: number): Phaser.GameObjects.Image {
    const img = this.scene.add.image(Math.round(x), Math.round(y), manifest.sprite(name).key).setOrigin(0.5, 1).setDepth(Depth.Unit).setAlpha(0);
    this.scene.tweens.add({ targets: img, alpha: 1, duration: 350 });
    return img;
  }

  /** 모두 거둠(서서히) */
  private clear(q: Live): void {
    if (this.cur === q) this.cur = null;
    const started = q.phase !== 'offer';
    q.haz?.destroy();
    const objs: Phaser.GameObjects.GameObject[] = [q.img, q.mark, q.label, q.ring, q.lines, ...(q.bridge ? [q.bridge.gfx] : []), ...q.props, ...q.decals, ...q.followers.map((w) => w.sprite)];
    for (const a of q.art.values()) {
      objs.push(a.count, ...a.folk.map((w) => w.sprite));
      if (a.voice) objs.push(a.voice);
    }
    if (q.item) objs.push(q.item);
    const live = [...new Set(objs)].filter((o) => o.active);
    for (const o of live) this.scene.tweens.killTweensOf(o);
    this.scene.tweens.add({ targets: live, alpha: 0, duration: 600, onComplete: () => live.forEach((o) => o.destroy()) });
    if (started) this.h.onPhase('end', q.id);
  }

  destroy(): void {
    const q = this.cur;
    this.cur = null;
    if (!q) return;
    q.haz?.destroy();
  }
}
