import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import {
  activeHazards,
  barragePoint,
  between,
  distToLine,
  distToPath,
  hazardValue,
  openTargets,
  pickQuest,
  placeSpots,
  pushTrail,
  scatter,
  shortcutMines,
  sniperAngle,
  startQuest,
  stepCold,
  stepQuest,
  tierEase,
  timeLeft,
  trailPoint,
  waveCount,
  windingPath,
  type QuestDef,
  type QuestFile,
  type QuestRun,
} from '../src/core/quest';
import { addMasteryXp, addWebBonus, buildWeb, points, resetWeb, unlockNode, type WebData } from '../src/core/web';
import { createRng } from '../src/core/rng';
import { EFFECTS } from '../src/systems/effects';
import questJson from '../src/data/quests.json';
import terrain from '../src/data/terrain.json';
import { inStream, nearestStream, type TerrainCfg } from '../src/core/terrain';
import assets from '../src/data/assets.json';
import ambient from '../src/data/ambient.json';
import feel from '../src/data/feel.json';
import guide from '../src/data/guide.json';
import music from '../src/data/music.json';
import sfx from '../src/data/sfx.json';
import characters from '../src/data/characters.json';
import mapData from '../src/data/map.json';
import webJson from '../src/data/skillWeb.json';

const STREAMS = terrain.stages as unknown as Record<string, TerrainCfg>;
const DATA = questJson as unknown as QuestFile;
const QUESTS = Object.entries(DATA.quests);
const WEB = webJson as unknown as WebData;

const def: Pick<QuestDef, 'steps' | 'limitSec'> = {
  limitSec: 10,
  steps: [
    { at: ['a', 'b'], hold: 1000, radius: 40, take: 'baby', text: '' },
    { at: ['giver'], hold: 0, radius: 40, give: true, text: '' },
  ],
};
const at = (...ids: string[]) => (s: string) => ids.includes(s);
/** 100ms씩 n번 */
function run(r: QuestRun, inside: (s: string) => boolean, n: number, from: number) {
  const events: string[] = [];
  for (let i = 1; i <= n; i++) {
    const o = stepQuest(def, r, inside, 100, from + i * 100, 0.5);
    r = o.run;
    events.push(...o.events.map((e) => e.type));
  }
  return { r, events };
}

describe('사연 퀘스트 단계(core/quest)', () => {
  it('지점 안에서 버티면 차고, 밖에 나가면 decayMul 속도로 줄어듦', () => {
    let r = startQuest('T', def, 0);
    ({ r } = run(r, at('a'), 6, 0));
    expect(r.progress[0]).toBeCloseTo(600);
    ({ r } = run(r, at(), 4, 600));
    expect(r.progress[0]).toBeCloseTo(400);
    ({ r } = run(r, at(), 20, 1000));
    expect(r.progress[0]).toBe(0);
    expect(r.state).toBe('active');
  });

  it('여러 지점은 순서 없이 모두 채워야 다음 단계 — 물건을 들고, 건네면 완수', () => {
    let r = startQuest('T', def, 0);
    let o = run(r, at('b'), 10, 0);
    r = o.r;
    expect(o.events).toEqual(['target']);
    expect(openTargets(def, r)).toEqual(['a']);
    o = run(r, at('a'), 10, 1000);
    r = o.r;
    expect(o.events).toEqual(['target', 'take', 'step']);
    expect(r).toMatchObject({ step: 1, carrying: 'baby', state: 'active' });
    expect(openTargets(def, r)).toEqual(['giver']);
    o = run(r, at('giver'), 1, 2000);
    expect(o.events).toEqual(['target', 'give', 'complete']);
    expect(o.r).toMatchObject({ carrying: null, state: 'complete' });
    // 끝난 뒤에는 아무 일도 없음
    expect(run(o.r, at('a', 'giver'), 5, 3000).events).toEqual([]);
    expect(openTargets(def, o.r)).toEqual([]);
  });

  it('제한 시간이 다 되면 실패(한 번만)', () => {
    const r = startQuest('T', def, 5000);
    expect(timeLeft(def, r, 5000)).toBe(10);
    expect(timeLeft(def, r, 20000)).toBe(0);
    const o = run(r, at('a'), 120, 5000);
    expect(o.r.state).toBe('failed');
    expect(o.events.filter((e) => e === 'fail')).toHaveLength(1);
  });
});

describe('사연 퀘스트 자리·고르기', () => {
  it('지역 목록에서 이번 판에 안 나온 사연만 고름', () => {
    const rng = createRng('q');
    const stages = { S1: ['A', 'B', 'C'] };
    const seen = new Set<string | null>();
    for (let i = 0; i < 60; i++) seen.add(pickQuest(stages, 'S1', rng));
    expect([...seen].sort()).toEqual(['A', 'B', 'C']);
    for (let i = 0; i < 20; i++) expect(pickQuest(stages, 'S1', rng, ['A', 'C'])).toBe('B');
    expect(pickQuest(stages, 'S1', rng, ['A', 'B', 'C'])).toBeNull();
    expect(pickQuest(stages, 'S9', rng)).toBeNull();
  });

  it('많이 완수한 사연일수록 덜 나옴(그래도 나오기는 함)', () => {
    const rng = createRng('told');
    const n = { A: 0, B: 0, C: 0 };
    for (let i = 0; i < 2000; i++) n[pickQuest({ S1: ['A', 'B', 'C'] }, 'S1', rng, [], { A: 4, B: 1 }) as 'A']++;
    // 가중치 0.2 : 0.5 : 1
    expect(n.C).toBeGreaterThan(n.B * 1.6);
    expect(n.B).toBeGreaterThan(n.A * 1.8);
    expect(n.A).toBeGreaterThan(120);
  });

  it('물가 지점은 실제 강줄기 위로, 다리 건너편 방향은 정한 대로', () => {
    const s = STREAMS.S10!.streams!;
    const q = DATA.quests.Q07!;
    let far = 0;
    for (let seed = 1; seed <= 30; seed++) {
      const rng = createRng(`w${seed}`);
      const giver = { x: (rng.next() - 0.5) * 6000, y: (rng.next() - 0.5) * 6000 };
      const water = (p: { x: number; y: number }) => nearestStream(s, seed, p.x, p.y);
      const p = placeSpots(q, giver, rng, DATA.squash, { water });
      expect(inStream(s, seed, p.river!.x, p.river!.y), `${seed}`).toBe(true);
      far = Math.max(far, Math.hypot(p.river!.x - p.cave!.x, p.river!.y - p.cave!.y));
    }
    // 강에 맞추느라 너무 멀어지지 않음(정한 거리 420~500)
    expect(far).toBeLessThan(620);
    const b = placeSpots(DATA.quests.Q12!, { x: 0, y: 0 }, createRng('b'), DATA.squash, { base: Math.PI / 2 });
    for (const id of ['r1', 'r2', 'r3']) expect(b[id]!.y, `${id}은 강 건너(아래쪽)`).toBeGreaterThan(200);
  });

  it('지점은 정한 거리 안에, 세로는 squash배로 놓이고 between은 두 지점 사이', () => {
    const rng = createRng('spots');
    for (let i = 0; i < 40; i++) {
      const p = placeSpots({ spots: { far: { label: 'f', dist: [500, 600] }, mid: { label: 'm', dist: [], between: ['giver', 'far', 0.5, 30] } } }, { x: 100, y: 50 }, rng, 0.8);
      const far = p.far!;
      const d = Math.hypot(far.x - 100, (far.y - 50) / 0.8);
      expect(d).toBeGreaterThanOrEqual(499.9);
      expect(d).toBeLessThanOrEqual(600.1);
      expect(Math.hypot(p.mid!.x - (100 + far.x) / 2, p.mid!.y - (50 + far.y) / 2)).toBeCloseTo(30);
      expect(p.giver).toEqual({ x: 100, y: 50 });
    }
  });

  it('줄지어 따라오기: 지나온 길을 따라 정한 거리 뒤', () => {
    let trail: { x: number; y: number }[] = [];
    for (let x = 0; x <= 200; x += 5) trail = pushTrail(trail, { x, y: 0 }, 10, 50);
    expect(trail[0]!.x).toBe(200);
    expect(trailPoint({ x: 200, y: 0 }, trail, 40)).toEqual({ x: 160, y: 0 });
    // 꺾인 길도 길을 따라 잼
    expect(trailPoint({ x: 0, y: 30 }, [{ x: 0, y: 0 }, { x: -50, y: 0 }], 50)).toEqual({ x: -20, y: 0 });
    // 길이 모자라면 길 끝
    expect(trailPoint({ x: 0, y: 0 }, [{ x: 10, y: 0 }], 99)).toEqual({ x: 10, y: 0 });
    expect(pushTrail(trail, { x: 203, y: 0 }, 10, 50)).toBe(trail);
    expect(pushTrail(trail, { x: 300, y: 0 }, 10, 5)).toHaveLength(5);
  });

  it('흩뿌리기: 구역 안, 서로 떨어지고, 목표와 발자국 길에서 비켜남', () => {
    const rng = createRng('mines');
    const c = { x: 0, y: 0 };
    const path = windingPath(rng, { x: -900, y: 0 }, c, 5, 130);
    expect(path[0]).toEqual({ x: -900, y: 0 });
    expect(path[path.length - 1]).toEqual(c);
    // 부드럽게 굽음: 한 마디에 40도 넘게 꺾이지 않고, 곧은 길보다 조금만 멂
    let long = 0;
    for (let i = 1; i < path.length; i++) {
      const [p, q, r] = [path[i - 1]!, path[i]!, path[i + 1]];
      long += Math.hypot(q.x - p.x, q.y - p.y);
      if (!r) continue;
      const turn = Math.abs(Math.atan2(r.y - q.y, r.x - q.x) - Math.atan2(q.y - p.y, q.x - p.x));
      expect((turn * 180) / Math.PI).toBeLessThan(40);
    }
    expect(long).toBeGreaterThan(930);
    expect(long).toBeLessThan(1250);
    const list = scatter(rng, c, 420, 26, [{ x: 0, y: 0, r: 66 }], 46, path, 46);
    expect(list.length).toBeGreaterThan(20);
    list.forEach((p, i) => {
      expect(Math.hypot(p.x, p.y)).toBeLessThanOrEqual(420);
      expect(Math.hypot(p.x, p.y)).toBeGreaterThanOrEqual(66);
      expect(distToPath(p, path)).toBeGreaterThanOrEqual(46);
      list.slice(i + 1).forEach((q) => expect(Math.hypot(p.x - q.x, p.y - q.y)).toBeGreaterThanOrEqual(46));
    });
  });

  it('발자국을 버리고 질러가면 지뢰를 밟음(발자국 위에는 없음)', () => {
    let least = Infinity;
    for (let seed = 1; seed <= 40; seed++) {
      const rng = createRng(`short${seed}`);
      const path = windingPath(rng, { x: 0, y: 0 }, { x: 900, y: 0 }, 5, 130);
      const list = shortcutMines(rng, path, 42, 40);
      least = Math.min(least, list.length);
      for (const p of list) {
        expect(Math.abs(p.y)).toBeLessThanOrEqual(8);
        expect(distToPath(p, path)).toBeGreaterThanOrEqual(42);
      }
    }
    expect(least).toBeGreaterThanOrEqual(3);
    expect(shortcutMines(createRng('x'), [], 42, 40)).toEqual([]);
  });

  it('증원은 뒤쪽 지역일수록 적게(적 하나하나가 강하므로), 적어도 셋', () => {
    expect(waveCount(8, 1, 0.05)).toBe(8);
    expect(waveCount(8, 7, 0.05)).toBe(6);
    expect(waveCount(10, 10, 0.05)).toBe(6);
    expect(waveCount(4, 10, 0.1)).toBe(3);
    expect(waveCount(2, 10, 0.1)).toBe(2);
    expect(tierEase(1, 0.05)).toBe(1);
    expect(tierEase(7, 0.05)).toBeCloseTo(0.7);
    expect(tierEase(10, 0.2)).toBe(0.3);
  });

  it('저격은 달리는 앞쪽에서 노리고(lead), 서 있으면 아무 방향', () => {
    const rng = createRng('aim');
    const off = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
    for (let i = 0; i < 60; i++) expect(off(sniperAngle(rng, 1, 1, 20), 1 + Math.PI)).toBeLessThanOrEqual((20 * Math.PI) / 180 + 1e-9);
    let front = 0;
    for (let i = 0; i < 2000; i++) if (off(sniperAngle(rng, null, 1, 20), 0) < Math.PI / 4) front++;
    expect(front / 2000).toBeGreaterThan(0.2);
    expect(front / 2000).toBeLessThan(0.3);
  });

  it('거리·난수 계산', () => {
    expect(distToLine(10, 5, 0, 0, 0)).toBeCloseTo(5);
    expect(distToLine(0, 7, 3, 7, Math.PI / 2)).toBeCloseTo(3);
    expect(distToPath({ x: 5, y: 4 }, [{ x: 0, y: 0 }, { x: 10, y: 0 }])).toBeCloseTo(4);
    const rng = createRng('b');
    for (let i = 0; i < 50; i++) {
      const v = between(rng, [3, 5]);
      expect(v >= 3 && v <= 5).toBe(true);
      const zone = { x: 0, y: 0, r: 200 };
      const near = barragePoint(rng, zone, { x: 100, y: 0 }, 1, 50);
      expect(Math.hypot(near.x - 100, near.y)).toBeLessThanOrEqual(50);
      // 구역 밖에 있으면 플레이어를 노리지 않음
      const far = barragePoint(rng, zone, { x: 900, y: 0 }, 1, 50);
      expect(Math.hypot(far.x, far.y)).toBeLessThanOrEqual(200);
    }
  });

  it('체온은 따뜻한 곳에서 오르고 밖에서 내리며 0~max에 머묾', () => {
    const cfg = { max: 100, drainPerSec: 10, warmPerSec: 40 };
    expect(stepCold(100, false, 1000, cfg)).toBe(90);
    expect(stepCold(90, true, 1000, cfg)).toBe(100);
    expect(stepCold(3, false, 1000, cfg)).toBe(0);
  });

  it('위험은 정한 단계에서만, 수치는 사연 값이 기본값보다 먼저', () => {
    const d = { hazards: [{ type: 'sniper' as const, steps: [1] }, { type: 'ambush' as const, count: 12 }] };
    expect(activeHazards(d, 0).map((h) => h.type)).toEqual(['ambush']);
    expect(activeHazards(d, 1)).toHaveLength(2);
    expect(hazardValue(d.hazards[1]!, { count: 5, everyMs: 900 }, 'count')).toBe(12);
    expect(hazardValue(d.hazards[1]!, { count: 5, everyMs: 900 }, 'everyMs')).toBe(900);
    expect(hazardValue(d.hazards[1]!, undefined, 'nope')).toBe(0);
  });
});

describe('성장 포인트(사연 완수)', () => {
  const g = buildWeb(WEB, 'A01');
  it('완수 포인트는 쓸 수 있는 포인트에 더해지고, 칸을 열거나 초기화하거나 경험치를 얻어도 남음', () => {
    let cw = addWebBonus(undefined, 1);
    expect(points(g, cw, WEB.mastery)).toMatchObject({ total: 1, free: 1 });
    cw = unlockNode(g, cw, WEB.mastery, g.nodes.find((n) => n.ring === 1 && n.cost === 1)!.id);
    expect(points(g, cw, WEB.mastery)).toMatchObject({ total: 1, spent: 1, free: 0 });
    cw = addMasteryXp(cw, 10);
    cw = addWebBonus(cw, 1);
    expect(points(g, cw, WEB.mastery)).toMatchObject({ total: 2, free: 1 });
    cw = resetWeb(g, cw);
    expect(points(g, cw, WEB.mastery)).toMatchObject({ total: 2, spent: 0, free: 2 });
    expect(cw.bonus).toBe(2);
  });
});

describe('사연 데이터(quests.json)', () => {
  const sprites = assets.sprites as unknown as Record<string, unknown>;
  const spriteOk = (n: string) => n in sprites && existsSync(`public/assets/sprites/${n}.png`);

  it('사연이 10개 이상, 모든 지역에 서로 다른 사연이 등장 횟수보다 많음', () => {
    expect(QUESTS.length).toBeGreaterThanOrEqual(10);
    for (const n of mapData.nodes) {
      const list = DATA.stages[n.id] ?? [];
      expect(new Set(list).size, n.id).toBe(list.length);
      expect(list.length, n.id).toBeGreaterThan(DATA.atSec.length);
      for (const q of list) expect(DATA.quests[q], `${n.id} ${q}`).toBeDefined();
    }
    const used = new Set(Object.values(DATA.stages).flat());
    for (const [id] of QUESTS) expect(used.has(id), id).toBe(true);
  });

  it.each(QUESTS)('%s: 사람·물건·지점·그림·얼굴이 모두 있음', (qid, q) => {
    const giver = DATA.givers[q.giver];
    expect(giver).toBeDefined();
    for (const s of [giver!.wait, giver!.done, ...giver!.deco.map((d) => d[0])]) expect(spriteOk(s), s).toBe(true);
    const spots = new Set(['giver', ...Object.keys(q.spots)]);
    const order = ['giver'];
    for (const [id, s] of Object.entries(q.spots)) {
      // 앞에 놓인 지점만 가리킬 수 있음
      for (const ref of s.between ? [s.between[0], s.between[1]] : [s.from ?? 'giver']) expect(order, `${id} → ${ref}`).toContain(ref);
      if (!s.between) expect(s.dist[0]!).toBeLessThanOrEqual(s.dist[1]!);
      for (const n of [s.sprite, s.doneSprite, ...(s.deco ?? []).map((d) => d[0])]) if (n) expect(spriteOk(n), n).toBe(true);
      expect(Boolean(s.sprite) || Boolean(s.join?.length) || Boolean(s.deco?.length), `${id} 보이는 것`).toBe(true);
      // 화살표 이름·외침은 짧게
      expect(s.label.length, id).toBeGreaterThan(0);
      expect(s.label.length, s.label).toBeLessThanOrEqual(8);
      expect((s.voice ?? '').length, s.voice).toBeLessThanOrEqual(12);
      for (const l of s.join ?? []) {
        const look = DATA.looks[l];
        expect(look, l).toBeDefined();
        if (look?.unit) expect(look.unit in ambient.critters && existsSync(`public/assets/critters/${look.unit}_walk.png`)).toBe(true);
        else expect(spriteOk(look?.sprite ?? '')).toBe(true);
      }
      order.push(id);
    }
    let carrying = false;
    for (const st of q.steps) {
      expect(st.at.length).toBeGreaterThan(0);
      for (const a of st.at) expect(spots.has(a), a).toBe(true);
      expect(st.radius).toBeGreaterThanOrEqual(40);
      expect(st.text.length).toBeGreaterThan(5);
      expect(st.text.length).toBeLessThanOrEqual(34);
      if (st.give) {
        const joined = Object.values(q.spots).some((s) => s.join);
        expect(carrying || joined, '건넬 것이 있음').toBe(true);
        carrying = false;
      }
      if (st.take) {
        const item = DATA.items[st.take];
        expect(item, st.take).toBeDefined();
        expect(spriteOk(item!.sprite)).toBe(true);
        expect(item!.speed).toBeGreaterThan(0.5);
        expect(item!.speed).toBeLessThanOrEqual(1);
        carrying = true;
      }
    }
    expect(carrying, '마지막에는 물건을 건넴').toBe(false);
    for (const ref of [...(q.wire ?? []), ...(q.prints ? [q.prints.from, q.prints.to] : []), ...(q.strike && !['player', 'bridge'].includes(q.strike.at) ? [q.strike.at] : [])]) expect(spots.has(ref), ref).toBe(true);
    if (q.strike?.at === 'bridge') expect(q.bridge, '다리를 끊으려면 다리가 있어야 함').toBe(true);
    // 다리·물가 사연은 강이 흐르는 지역에만
    if (q.bridge || Object.values(q.spots).some((s) => s.water))
      for (const [stage, list] of Object.entries(DATA.stages)) if (list.includes(qid)) expect(STREAMS[stage]?.streams, `${stage} 강`).toBeDefined();
    for (const r of q.reward ?? []) expect(EFFECTS[r.effect], r.effect).toBeDefined();
  });

  it.each(QUESTS)('%s: 위험이 있고(어려움), 있는 지점·단계만 가리킴', (_id, q) => {
    const hz = q.hazards ?? [];
    expect(new Set(hz.map((h) => h.type)).size).toBeGreaterThanOrEqual(2);
    for (const h of hz) {
      expect(DATA.hazard[h.type], h.type).toBeDefined();
      if (h.at) {
        expect(h.at in q.spots || h.at === 'giver', h.at).toBe(true);
        expect(hazardValue(h, DATA.hazard[h.type], 'radius')).toBeGreaterThan(50);
      } else expect(['sniper', 'cold', 'ambush']).toContain(h.type);
      for (const s of h.steps ?? []) expect(q.steps[s]).toBeDefined();
      if (h.type === 'cold') {
        const warm = h.warm as string[];
        expect(warm.length).toBeGreaterThan(0);
        for (const w of warm) expect(w === 'giver' || w in q.spots, w).toBe(true);
      }
      // 예고는 피할 수 있을 만큼(0.9초 이상)
      if (h.type === 'barrage' || h.type === 'sniper') expect(hazardValue(h, DATA.hazard[h.type], 'warnMs')).toBeGreaterThanOrEqual(900);
    }
  });

  it.each(QUESTS)('%s: 곧장 달려도 제한 시간의 1/3은 걸리고, 헛걸음할 여유도 있음', (_id, q) => {
    const speed = 120;
    let worst = 0;
    let best = Infinity;
    for (let i = 0; i < 40; i++) {
      const rng = createRng(`t${i}`);
      const spots = placeSpots(q, { x: 0, y: 0 }, rng, DATA.squash);
      // 발자국을 따라가는 사연은 굽은 길을 걷는 만큼
      const pr = q.prints;
      const path = pr ? windingPath(rng, spots[pr.from]!, spots[pr.to]!, pr.n, pr.amp) : [];
      const walk = path.slice(1).reduce((a, p, k) => a + Math.hypot(p.x - path[k]!.x, p.y - path[k]!.y), 0);
      let pos = { x: 0, y: 0 };
      let mul = 1;
      let joined = 0;
      let sec = 0;
      for (const st of q.steps) {
        for (const a of st.at) {
          const p = { ...spots[a]! };
          const move = q.spots[a]?.move ?? 0;
          sec += Math.max(0, (walk || Math.hypot(p.x - pos.x, p.y - pos.y)) - st.radius) / (speed * mul * DATA.joinSpeed ** joined - move);
          sec += st.hold / 1000;
          if (move) {
            const len = Math.hypot(p.x, p.y);
            const far = move * sec;
            p.x += (p.x / len) * far;
            p.y += (p.y / len) * far;
          }
          pos = p;
          joined += q.spots[a]?.join?.length && !st.take ? q.spots[a]!.join!.length : 0;
        }
        if (st.give) mul = 1;
        if (st.take) mul = DATA.items[st.take]!.speed;
      }
      worst = Math.max(worst, sec);
      best = Math.min(best, sec);
    }
    expect(best / q.limitSec, `가장 빠를 때 ${best.toFixed(1)}초`).toBeGreaterThan(0.33);
    expect(worst / q.limitSec, `가장 멀 때 ${worst.toFixed(1)}초`).toBeLessThan(0.72);
  });

  it('대사: 수락·완수·실패가 모두 있고, 얼굴 그림이 있으며, 한 줄이 짧음(대사 상자 두 줄)', () => {
    for (const [id, q] of QUESTS) {
      for (const when of ['accept', 'done', 'fail'] as const) expect(q.lines[when]?.length ?? 0, `${id} ${when}`).toBeGreaterThan(0);
      for (const [face, text] of Object.values(q.lines).flat()) {
        if (face !== 'hero') expect(existsSync(`public/assets/portraits/${face}.png`), face).toBe(true);
        expect(text.length, text).toBeLessThanOrEqual(42);
      }
      expect(q.story.length, id).toBeLessThanOrEqual(60);
    }
  });

  it('부르는 소리·연출·눈부심·안내·음악이 모두 데이터에 있음', () => {
    const src = ['src/systems/quests.ts', 'src/systems/questHazards.ts', 'src/scenes/BattleScene.ts'].map((f) => readFileSync(f, 'utf8')).join('\n');
    const names = (re: RegExp) => [...new Set([...src.matchAll(re)].map((m) => m[1]!))];
    const cues = names(/h\.audio\('(\w+)'/g);
    expect(cues.length).toBeGreaterThan(6);
    for (const c of cues) expect(sfx.cues, c).toHaveProperty(c);
    for (const p of names(/h\.feel\('(\w+)'/g)) expect(feel.presets, p).toHaveProperty(p);
    for (const g of names(/h\.glare\('(\w+)'/g)) expect(feel.glare, g).toHaveProperty(g);
    for (const tip of names(/h\.tip\('(\w+)'/g)) expect(guide.tips, tip).toHaveProperty(tip);
    expect(sfx.bgm.tracks).toHaveProperty('bgm_quest');
    expect(music.songs).toHaveProperty('bgm_quest');
  });

  it('표현 원칙: 피·시신·죽음 묘사 낱말이 없음(PRD §1), 실존 인물 직함도 없음', () => {
    const text = JSON.stringify({ q: DATA.quests, g: DATA.givers, i: DATA.items });
    for (const w of ['피투성이', '시체', '시신', '죽었', '죽은', '사망', '참수', '학살', '대통령', '장군']) expect(text.includes(w), w).toBe(false);
  });

  it('캐릭터 이동 속도로 저격 사선을 벗어날 수 있음(멈춘 뒤 남은 시간)', () => {
    const slowest = Math.min(...Object.values(characters.characters as unknown as Record<string, { stats?: { moveSpeed: number }; moveSpeed?: number }>).map((c) => c.stats?.moveSpeed ?? c.moveSpeed ?? 100));
    for (const [id, q] of QUESTS) {
      for (const h of q.hazards ?? []) {
        if (h.type !== 'sniper') continue;
        const v = (k: string) => hazardValue(h, DATA.hazard.sniper, k);
        const free = (v('warnMs') * (1 - v('lockFrac'))) / 1000;
        expect(free * slowest * 0.62, `${id} 느린 캐릭터가 들것을 끌 때`).toBeGreaterThan(v('width'));
      }
    }
  });
});
