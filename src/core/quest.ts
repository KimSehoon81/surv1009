// 사연 퀘스트(2026-12-26, 사용자 요청): 전투 중 도움을 청하는 사람(NPC)에게 다가가면 사연을 듣고 수락.
// 지점에 가서 버티기·물건 들고 돌아오기 같은 단계를 제한 시간 안에 끝내면 그 캐릭터의 성장 지도 포인트 +1.
// 여기는 규칙·위치 계산만(Phaser 없음). 그리기·위험(포격·저격·증원·혹한·지뢰·유빙) 연출은 systems/quests, 수치는 data/quests.json
import type { Rng } from './rng';

export interface QuestStepDef {
  /** 목표 지점('giver' = 사연을 들려준 사람, 그 밖은 spots id). 여럿이면 모두(순서 무관) */
  at: string[];
  /** 안에서 버텨야 하는 ms(0 = 닿으면 바로). 밖에 나가면 decayMul 속도로 줄어듦 */
  hold: number;
  radius: number;
  /** 이 단계를 마치면 드는 물건(items id) */
  take?: string;
  /** 이 단계를 마치면 든 물건을 건넴 */
  give?: boolean;
  /** 이 단계를 마치면 우방군 엄호 분대가 달려와 이 시간(ms) 동안 함께 싸움(느린 사람들을 데리고 갈 때) */
  cover?: number;
  text: string;
}

export interface QuestSpotDef {
  /** 화면 밖 화살표에 뜨는 짧은 이름 */
  label: string;
  /** 그 자리에서 들려오는 외침(목표를 채울 때까지) */
  voice?: string;
  /** 기준 지점(기본 giver) */
  from?: string;
  /** 기준에서 떨어진 거리 [최소, 최대] px */
  dist: number[];
  /** 퀘스트 기준 방향에서 돈 각(도). 없으면 아무 방향 */
  angle?: number;
  /** 두 지점 사이(t = 0~1) + 옆으로 비킨 거리(side px). 있으면 from·dist·angle 대신 */
  between?: [string, string, number, number?];
  /** 물가: 가장 가까운 강줄기 위로 옮겨 놓음(그 지역에 강이 있을 때) */
  water?: boolean;
  /** 기준 지점에서 멀어지는 쪽으로 움직이는 지점(px/초) — 끌려가는 행렬처럼 따라잡아야 하는 목표 */
  move?: number;
  /** 이 목표를 채우면 줄지어 따라나서는 사람들(looks id). 그때까지는 그 자리에 서 있음 */
  join?: string[];
  /** 따라나서기 전까지 밧줄로 이어 그림(끌려가는 행렬) */
  rope?: boolean;
  /** 그림(sprites 이름)과 목표를 채운 뒤 그림, 둘레 소품 [그림, dx, dy] */
  sprite?: string;
  doneSprite?: string;
  deco?: [string, number, number][];
  /** 목표를 채우면 소품을 치움(찾은 사람·물건이 소품일 때) */
  hideDeco?: boolean;
}

export type QuestHazardType = 'barrage' | 'sniper' | 'ambush' | 'cold' | 'mines' | 'slow';

export interface QuestHazardDef {
  type: QuestHazardType;
  /** 위험 구역 중심(spots id 또는 giver). sniper·cold는 없어도 됨 */
  at?: string;
  radius?: number;
  /** 이 단계(0부터)에서만. 없으면 내내 */
  steps?: number[];
  [k: string]: unknown;
}

/** [얼굴(초상화 id, 'hero' = 주인공), 대사] */
export type QuestLine = [string, string];

export interface QuestEffect {
  effect: string;
  params: Record<string, number | string>;
}

export interface QuestDef {
  name: string;
  giver: string;
  limitSec: number;
  /** 완수했을 때 띄우는 실제 역사 한 줄 */
  story: string;
  spots: Record<string, QuestSpotDef>;
  steps: QuestStepDef[];
  hazards?: QuestHazardDef[];
  lines: Partial<Record<'accept' | 'take' | 'done' | 'fail', QuestLine[]>>;
  /** 눈밭 사연: 눈 데칼·눈발 */
  snow?: boolean;
  /** 발자국 길(지뢰는 길에서 clear px 안에 없음) */
  prints?: { from: string; to: string; n: number; amp: number; clear: number };
  /** 전화선을 잇는 순서 */
  wire?: string[];
  /** 사연을 푸는 동안 평소 적이 나오는 빠르기 배율(없으면 QuestFile.calm) */
  calm?: number;
  /** 수락하면 우방군 엄호 분대가 달려와 이 시간(ms) 동안 함께 싸움 */
  cover?: number;
  /** 강가 다리 앞에서 시작(강이 있는 지역): 다리를 그리고, 목표는 모두 강 건너에 */
  bridge?: boolean;
  reward?: QuestEffect[];
  /** 완수 순간 아군 포격(at = 지점 id 또는 player). bridge면 다리 폭파. delayMs 뒤부터, 한 발의 폭발 반경 blast */
  strike?: { at: string; radius: number; shells: number; mult: number; delayMs?: number; blast?: number };
}

/** 사람의 모습: unit = 걷기 시트가 있는 유닛(주변 생활 W04·W05), sprite = 한 장 그림(걸을 때 통통 튐) */
export interface QuestLook {
  unit?: string;
  sprite?: string;
}

export interface QuestGiver {
  name: string;
  /** 화살표용 짧은 이름 */
  short: string;
  face: string;
  wait: string;
  done: string;
  deco: [string, number, number][];
}

export interface QuestItem {
  name: string;
  sprite: string;
  /** 들고 있을 때 이동 배율 */
  speed: number;
  /** 들고 질주할 수 있는가 */
  sprint: boolean;
  /** held = 품에 안음, back = 등에 짐, follow = 뒤따라옴(join으로 나온 사람들) */
  show: 'held' | 'back' | 'follow';
}

/** data/quests.json */
export interface QuestFile {
  atSec: number[][];
  /** 사연 색(고리·화살표·제목) */
  color: string;
  offerMs: number;
  giverDistance: number[];
  /** 그 사람이 플레이어보다 위·아래로 벗어나는 만큼 [위(음수), 아래] px: 위 HUD 줄·아래 손패에 가리지 않게 */
  giverRise: number[];
  contactRadius: number;
  decayMul: number;
  keepMs: number;
  points: number;
  squash: number;
  joinSpeed: number;
  /** 사연을 푸는 동안 평소 적이 나오는 빠르기 배율(대신 사연의 증원이 옴) */
  calm: number;
  /** 평소 적의 빠르기와 증원 수를 지역 단계마다 줄이는 비율 */
  ease: number;
  follow: { gap: number; first: number; spacing: number; max: number };
  slowmo: { scale: number; ms: number };
  beepSec: number;
  hazard: Record<QuestHazardType, Record<string, number>>;
  looks: Record<string, QuestLook>;
  givers: Record<string, QuestGiver>;
  items: Record<string, QuestItem>;
  quests: Record<string, QuestDef>;
  stages: Record<string, string[]>;
}

export interface QuestRun {
  id: string;
  step: number;
  startMs: number;
  /** 지금 단계의 목표별 버틴 ms */
  progress: number[];
  done: boolean[];
  carrying: string | null;
  state: 'active' | 'complete' | 'failed';
}

export type QuestEvent =
  | { type: 'target'; step: number; index: number }
  | { type: 'step'; step: number }
  | { type: 'take'; item: string }
  | { type: 'give'; item: string }
  | { type: 'complete' }
  | { type: 'fail' };

export interface Point {
  x: number;
  y: number;
}

/**
 * 이 지역에 나올 수 있는 사연 중 하나, 이번 판에 이미 나온 것(used)은 빼고(없으면 null).
 * 완수한 횟수(done)가 많을수록 덜 나옴(1/(1+횟수)) — 아직 못 들은 사연부터
 */
export function pickQuest(stages: Record<string, readonly string[]>, stage: string, rng: Rng, used: readonly string[] = [], done: Record<string, number> = {}): string | null {
  const list = (stages[stage] ?? []).filter((id) => !used.includes(id));
  const weights = list.map((id) => 1 / (1 + (done[id] ?? 0)));
  let r = rng.next() * weights.reduce((a, b) => a + b, 0);
  for (const [i, id] of list.entries()) {
    r -= weights[i] ?? 0;
    if (r < 0) return id;
  }
  return list[list.length - 1] ?? null;
}

/** 뒤쪽 지역(tier)일수록 적 하나하나가 강하므로 수를 줄이는 배율: 단계마다 ease씩 */
export function tierEase(tier: number, ease: number): number {
  return Math.max(0.3, 1 - ease * Math.max(0, tier - 1));
}

/** 증원 수(뒤쪽 지역일수록 적게, 셋은 나옴) */
export function waveCount(count: number, tier: number, ease: number): number {
  return Math.max(Math.min(3, count), Math.round(count * tierEase(tier, ease)));
}

/** 위험의 수치 하나: 사연에 적은 값이 먼저, 없으면 종류별 기본값 */
export function hazardValue(h: QuestHazardDef, base: Record<string, number> | undefined, key: string): number {
  const v = h[key];
  return typeof v === 'number' ? v : (base?.[key] ?? 0);
}

/** [최소, 최대] 사이 값 */
export function between(rng: Rng, range: readonly number[]): number {
  const [lo = 0, hi = lo] = range;
  return lo + (hi - lo) * rng.next();
}

/** 자리 놓기에 필요한 지형: base = 정해진 기준 방향(라디안, 다리 건너편), water = 가장 가까운 강줄기 위의 점 */
export interface PlaceOpts {
  base?: number;
  water?: (p: Point) => Point | null;
}
/** 물가 지점이 있을 때 기준 방향을 뽑아 보는 횟수(강에 가장 가까운 배치를 고름) */
const WATER_TRIES = 24;

/**
 * 목표 지점 놓기(수락한 순간, 사연을 들려준 사람 기준). 정의 순서대로 놓으므로 from·between은 앞에 놓인 것만 가리킬 수 있음.
 * 세로는 squash배(화면이 가로로 길어 세로 목표가 너무 멀지 않게)
 */
export function placeSpots(def: Pick<QuestDef, 'spots'>, giver: Point, rng: Rng, squash = 0.8, opts: PlaceOpts = {}): Record<string, Point> {
  const lay = (base: number): Record<string, Point> => {
    const out: Record<string, Point> = { giver: { x: giver.x, y: giver.y } };
    for (const [id, s] of Object.entries(def.spots)) {
      if (s.between) {
        const [a, b, t, side = 0] = s.between;
        const pa = out[a] ?? giver;
        const pb = out[b] ?? giver;
        const dx = pb.x - pa.x;
        const dy = pb.y - pa.y;
        const len = Math.hypot(dx, dy) || 1;
        out[id] = { x: pa.x + dx * t + (-dy / len) * side, y: pa.y + dy * t + (dx / len) * side };
        continue;
      }
      const from = out[s.from ?? 'giver'] ?? giver;
      const a = s.angle !== undefined ? base + (s.angle * Math.PI) / 180 : rng.next() * Math.PI * 2;
      const d = between(rng, s.dist);
      out[id] = { x: from.x + Math.cos(a) * d, y: from.y + Math.sin(a) * d * squash };
    }
    return out;
  };
  const turn = () => rng.next() * Math.PI * 2;
  const wet = opts.water ? Object.keys(def.spots).filter((id) => def.spots[id]?.water) : [];
  if (wet.length === 0) return lay(opts.base ?? turn());
  let best = lay(opts.base ?? turn());
  let least = Infinity;
  for (let i = 0; i < WATER_TRIES; i++) {
    const out = lay(opts.base ?? turn());
    let off = 0;
    for (const id of wet) {
      const p = out[id] as Point;
      const w = opts.water?.(p);
      if (!w) return best;
      off += Math.hypot(w.x - p.x, w.y - p.y);
      out[id] = { x: w.x, y: w.y };
    }
    if (off < least) [best, least] = [out, off];
  }
  return best;
}

export function startQuest(id: string, def: Pick<QuestDef, 'steps'>, nowMs: number): QuestRun {
  const n = def.steps[0]?.at.length ?? 0;
  return { id, step: 0, startMs: nowMs, progress: new Array<number>(n).fill(0), done: new Array<boolean>(n).fill(false), carrying: null, state: 'active' };
}

/** 남은 시간(초, 0 이상) */
export function timeLeft(def: Pick<QuestDef, 'limitSec'>, run: Pick<QuestRun, 'startMs'>, nowMs: number): number {
  return Math.max(0, def.limitSec - (nowMs - run.startMs) / 1000);
}

/**
 * dtMs만큼 진행. inside(지점 id, 반경) = 플레이어가 그 지점 안에 있는가.
 * 시간이 다 되면 실패. 목표를 다 채우면 물건을 들거나 건네고 다음 단계(마지막이면 완수)
 */
export function stepQuest(
  def: Pick<QuestDef, 'steps' | 'limitSec'>,
  run: QuestRun,
  inside: (spot: string, radius: number) => boolean,
  dtMs: number,
  nowMs: number,
  decayMul: number,
): { run: QuestRun; events: QuestEvent[] } {
  if (run.state !== 'active') return { run, events: [] };
  if (timeLeft(def, run, nowMs) <= 0) return { run: { ...run, state: 'failed' }, events: [{ type: 'fail' }] };
  const st = def.steps[run.step];
  if (!st) return { run: { ...run, state: 'complete' }, events: [{ type: 'complete' }] };
  const events: QuestEvent[] = [];
  const progress = [...run.progress];
  const done = [...run.done];
  st.at.forEach((spot, i) => {
    if (done[i]) return;
    const inn = inside(spot, st.radius);
    const p = inn ? (progress[i] ?? 0) + dtMs : Math.max(0, (progress[i] ?? 0) - dtMs * decayMul);
    progress[i] = p;
    if (inn && p >= st.hold) {
      done[i] = true;
      progress[i] = st.hold;
      events.push({ type: 'target', step: run.step, index: i });
    }
  });
  const next: QuestRun = { ...run, progress, done };
  if (!done.every(Boolean)) return { run: next, events };
  if (st.give && next.carrying) {
    events.push({ type: 'give', item: next.carrying });
    next.carrying = null;
  }
  if (st.take) {
    next.carrying = st.take;
    events.push({ type: 'take', item: st.take });
  }
  const k = run.step + 1;
  const ns = def.steps[k];
  if (!ns) {
    next.state = 'complete';
    events.push({ type: 'complete' });
    return { run: next, events };
  }
  next.step = k;
  next.progress = new Array<number>(ns.at.length).fill(0);
  next.done = new Array<boolean>(ns.at.length).fill(false);
  events.push({ type: 'step', step: k });
  return { run: next, events };
}

/** 지금 단계에서 걸린 위험 */
export function activeHazards(def: Pick<QuestDef, 'hazards'>, step: number): QuestHazardDef[] {
  return (def.hazards ?? []).filter((h) => !h.steps || h.steps.includes(step));
}

/** 지금 단계 목표 중 아직 안 채운 지점(방향 표시·고리) */
export function openTargets(def: Pick<QuestDef, 'steps'>, run: QuestRun): string[] {
  const st = def.steps[run.step];
  if (!st || run.state !== 'active') return [];
  return st.at.filter((_, i) => !run.done[i]);
}

/** 지나온 길에 지금 자리를 더함(맨 앞이 최신). gap px 넘게 움직였을 때만, 길이는 max개까지 */
export function pushTrail(trail: readonly Point[], p: Point, gap: number, max: number): Point[] {
  const head = trail[0];
  if (head && Math.hypot(p.x - head.x, p.y - head.y) < gap) return trail as Point[];
  return [{ x: p.x, y: p.y }, ...trail.slice(0, Math.max(0, max - 1))];
}

/** 앞사람(head)에서 지나온 길을 따라 dist px 뒤(줄지어 따라오는 자리). 길이 모자라면 길 끝 */
export function trailPoint(head: Point, trail: readonly Point[], dist: number): Point {
  let left = dist;
  let a = head;
  for (const b of trail) {
    const d = Math.hypot(b.x - a.x, b.y - a.y);
    if (d >= left && d > 0) return { x: a.x + ((b.x - a.x) * left) / d, y: a.y + ((b.y - a.y) * left) / d };
    left -= d;
    a = b;
  }
  return { x: a.x, y: a.y };
}

/** a에서 b까지 구불구불한 길(n마디, 옆으로 amp px까지) — 눈밭의 발자국 */
export function windingPath(rng: Rng, a: Point, b: Point, n: number, amp: number): Point[] {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  let out: Point[] = [{ x: a.x, y: a.y }];
  for (let i = 1; i < n; i++) {
    const side = (i % 2 === 0 ? 1 : -1) * amp * (0.7 + 0.3 * rng.next());
    out.push({ x: a.x + (dx * i) / n + (-dy / len) * side, y: a.y + (dy * i) / n + (dx / len) * side });
  }
  out.push({ x: b.x, y: b.y });
  // 모서리를 두 번 깎아 사람이 걸은 듯 부드럽게(양 끝은 그대로)
  for (let pass = 0; pass < 2; pass++) {
    const cut: Point[] = [out[0] as Point];
    for (let i = 1; i < out.length; i++) {
      const p = out[i - 1] as Point;
      const q = out[i] as Point;
      if (i > 1) cut.push({ x: p.x * 0.75 + q.x * 0.25, y: p.y * 0.75 + q.y * 0.25 });
      if (i < out.length - 1) cut.push({ x: p.x * 0.25 + q.x * 0.75, y: p.y * 0.25 + q.y * 0.75 });
    }
    cut.push(out[out.length - 1] as Point);
    out = cut;
  }
  return out;
}

/** 발자국을 버리고 곧장 질러가면 밟게 되는 지뢰 자리: 길의 두 끝을 잇는 곧은 선 위에서 발자국과 clear px 넘게 벌어진 곳에 every px마다 */
export function shortcutMines(rng: Rng, path: readonly Point[], clear: number, every: number): Point[] {
  const a = path[0];
  const b = path[path.length - 1];
  if (!a || !b || path.length < 3) return [];
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const out: Point[] = [];
  for (let d = every; d < len; d += every) {
    const off = (rng.next() * 2 - 1) * 8;
    const p = { x: a.x + ((b.x - a.x) * d - (b.y - a.y) * off) / len, y: a.y + ((b.y - a.y) * d + (b.x - a.x) * off) / len };
    if (distToPath(p, path) >= clear) out.push(p);
  }
  return out;
}

/** 점에서 꺾은선(길)까지 가장 가까운 거리 */
export function distToPath(p: Point, path: readonly Point[]): number {
  let best = Infinity;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1] as Point;
    const b = path[i] as Point;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const l2 = dx * dx + dy * dy;
    const k = l2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
    best = Math.min(best, Math.hypot(p.x - (a.x + dx * k), p.y - (a.y + dy * k)));
  }
  return best;
}

/** 점에서 직선(한 점 + 각)까지 거리 — 저격 사선 판정 */
export function distToLine(px: number, py: number, lx: number, ly: number, angle: number): number {
  return Math.abs(-Math.sin(angle) * (px - lx) + Math.cos(angle) * (py - ly));
}

/**
 * 저격수가 쏘는 방향(라디안). 달리는 중이면 lead 확률로 앞쪽(±spreadDeg도)에서 마주 쏨 — 곧장 달리면 맞으니 옆으로 비켜야 함.
 * 서 있으면(heading null) 아무 방향
 */
export function sniperAngle(rng: Rng, heading: number | null, lead: number, spreadDeg: number): number {
  if (heading !== null && rng.next() < lead) return heading + Math.PI + ((rng.next() * 2 - 1) * spreadDeg * Math.PI) / 180;
  return rng.next() * Math.PI * 2;
}

/** 체온: 따뜻한 곳(모닥불 곁)이면 오르고 아니면 내려감(0~max) */
export function stepCold(value: number, warm: boolean, dtMs: number, cfg: { max: number; drainPerSec: number; warmPerSec: number }): number {
  const d = (dtMs / 1000) * (warm ? cfg.warmPerSec : -cfg.drainPerSec);
  return Math.max(0, Math.min(cfg.max, value + d));
}

/** 포격 낙하 지점: bias 확률로 플레이어 근처(구역 안에 있을 때), 아니면 구역 안 아무 곳 */
export function barragePoint(rng: Rng, zone: Point & { r: number }, player: Point, bias: number, near: number): Point {
  const inZone = Math.hypot(player.x - zone.x, player.y - zone.y) <= zone.r;
  if (inZone && rng.next() < bias) {
    const a = rng.next() * Math.PI * 2;
    const d = rng.next() * near;
    return { x: player.x + Math.cos(a) * d, y: player.y + Math.sin(a) * d };
  }
  const a = rng.next() * Math.PI * 2;
  const d = Math.sqrt(rng.next()) * zone.r;
  return { x: zone.x + Math.cos(a) * d, y: zone.y + Math.sin(a) * d };
}

/** 구역 안에 count개를 서로 gap 이상, keepOut(목표·사람 둘레)과 path(발자국 길, pathGap px)에서 떨어뜨려 흩뿌림(지뢰·유빙). 자리가 없으면 덜 놓음 */
export function scatter(
  rng: Rng,
  c: Point,
  radius: number,
  count: number,
  keepOut: readonly (Point & { r: number })[],
  gap: number,
  path: readonly Point[] = [],
  pathGap = 0,
): Point[] {
  const out: Point[] = [];
  for (let tries = 0; out.length < count && tries < count * 30; tries++) {
    const a = rng.next() * Math.PI * 2;
    const d = Math.sqrt(rng.next()) * radius;
    const p = { x: c.x + Math.cos(a) * d, y: c.y + Math.sin(a) * d };
    if (keepOut.some((k) => Math.hypot(p.x - k.x, p.y - k.y) < k.r)) continue;
    if (path.length > 1 && distToPath(p, path) < pathGap) continue;
    if (out.some((q) => Math.hypot(p.x - q.x, p.y - q.y) < gap)) continue;
    out.push(p);
  }
  return out;
}
