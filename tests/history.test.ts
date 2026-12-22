import { describe, expect, it } from 'vitest';
import stages from '../src/data/stages.json';
import mapData from '../src/data/map.json';
import terrain from '../src/data/terrain.json';
import ambient from '../src/data/ambient.json';
import props from '../src/data/props.json';
import floor from '../src/data/floor.json';
import unlocks from '../src/data/unlocks.json';
import music from '../src/data/music.json';
import enemies from '../src/data/enemies.json';
import intro from '../src/data/stageIntro.json';

type St = { name: string; tier?: number; floor: string; bgm?: string; bossBgm?: string; bossName?: string; boss: { enemy: string }; history?: { date: string; place: string; lines: string[] }; phases: { spawns: { enemy: string }[] }[]; elites: { enemy: string }[] };
const S = stages.stages as unknown as Record<string, St>;
const order = mapData.nodes.map((n) => n.id);
const E = enemies.enemies as Record<string, { name: string }>;

describe('15개 지역·시대적 배경(2026-11-28)', () => {
  it('지역마다 날짜·장소·두 줄 배경(한 줄은 화면에 들어가게 짧게)', () => {
    for (const id of order) {
      const h = S[id]?.history;
      expect(h, id).toBeDefined();
      expect(h?.date, id).toMatch(/^1950\. /);
      expect(h?.lines.length, id).toBe(2);
      for (const l of h?.lines ?? []) expect(l.length, `${id}: ${l}`).toBeLessThanOrEqual(46);
    }
  });

  it('난이도 단계(tier)는 날짜순으로 줄지 않고 1에서 10까지', () => {
    const tiers = order.map((id) => S[id]?.tier ?? 0);
    expect(tiers[0]).toBe(1);
    expect(tiers[tiers.length - 1]).toBe(10);
    for (let i = 1; i < tiers.length; i++) expect(tiers[i], order[i]).toBeGreaterThanOrEqual(tiers[i - 1] ?? 0);
  });

  it('보스 이름은 지역마다 다름(같은 그림을 쓰는 보스는 bossName으로)', () => {
    const names = order.map((id) => S[id]?.bossName ?? E[S[id]?.boss.enemy ?? '']?.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it('고증: 중공군(E31~E40·E46~E48 계열)은 청천강(10.25) 이전 지역에 나오지 않음', () => {
    const chinese = new Set(['E31', 'E32', 'E33', 'E34', 'E35', 'E36', 'E37']);
    const before = order.slice(0, order.indexOf('S8'));
    for (const id of before) {
      const st = S[id];
      const ids = [...(st?.phases.flatMap((p) => p.spawns.map((x) => x.enemy)) ?? []), ...(st?.elites.map((e) => e.enemy) ?? []), st?.boss.enemy ?? ''];
      for (const e of ids) expect(chinese.has(e), `${id}: ${e}`).toBe(false);
    }
  });

  it('새 지역도 바닥·지형·주변 생활·소품·음악·해금 칸이 있음', () => {
    for (const id of order) {
      const st = S[id];
      expect((floor as Record<string, unknown>)[st?.floor ?? ''], `${id} floor`).toBeDefined();
      expect((terrain.stages as Record<string, unknown>)[id], `${id} terrain`).toBeDefined();
      expect((ambient.stages as Record<string, unknown>)[id], `${id} ambient`).toBeDefined();
      expect((props.stages as Record<string, unknown>)[id], `${id} props`).toBeDefined();
      expect((music.songs as Record<string, unknown>)[st?.bgm ?? ''], `${id} bgm`).toBeDefined();
      expect((music.songs as Record<string, unknown>)[st?.bossBgm ?? ''], `${id} bossBgm`).toBeDefined();
      expect((unlocks.stages as Record<string, unknown>)[id], `${id} unlocks`).toBeDefined();
    }
  });

  it('자막 시간: 다 나오기까지 짧게(배경 두 줄 기준 7초 이하)', () => {
    const longest = Math.max(...order.map((id) => (S[id]?.history?.lines ?? []).join('').length));
    const total = intro.linesAt + longest * intro.typeMs + 500 + intro.holdMs + intro.outMs;
    expect(total).toBeLessThanOrEqual(7000);
  });
});
