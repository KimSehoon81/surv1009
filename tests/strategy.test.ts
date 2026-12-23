// 2026-12-23: 추천 덱 종류·초상화·폭발 그림·전공 강화 데이터 검사
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import cardsData from '../src/data/cards.json';
import combosData from '../src/data/combos.json';
import archData from '../src/data/deckArchetypes.json';
import portraits from '../src/data/portraits.json';
import bursts from '../src/data/bursts.json';
import mapData from '../src/data/map.json';
import npcData from '../src/data/npcs.json';
import cues from '../src/data/cues.json';
import cardRules from '../src/data/cardRules.json';
import { archetypeDeck, comboCoverage, validateDeck, type DeckCard, type DeckRules } from '../src/core/deckBuild';

const CARDS = cardsData.cards as Record<string, DeckCard>;
const RULES = cardsData.deckRules as DeckRules;
const ALL = Object.keys(CARDS);
const asset = (rel: string) => existsSync(join(__dirname, '..', 'public', 'assets', rel));

describe('추천 덱 종류', () => {
  it('종류마다 규칙에 맞는 20장, 노리는 조합을 1개 이상 만들 수 있고, 서로 다른 덱', () => {
    const seen = new Set<string>();
    expect(archData.list.length).toBeGreaterThanOrEqual(10);
    for (const a of archData.list) {
      const deck = archetypeDeck(CARDS, combosData.combos, RULES, ALL, a);
      expect(deck, a.id).toHaveLength(RULES.size);
      expect(validateDeck(deck, CARDS, RULES, ALL), a.id).toEqual([]);
      for (const i of a.combos) expect(combosData.combos[i], `${a.id} combo ${i}`).toBeDefined();
      const aimed = a.combos.map((i) => combosData.combos[i]!).filter(Boolean);
      if (aimed.length > 0) expect(comboCoverage(deck, CARDS, aimed), a.id).toBeGreaterThanOrEqual(1);
      // 중심 병과가 가장 많음(장수가 넉넉한 정보 카드와 한 장 차이까지)
      if (a.tags[0]) {
        const count = (t: string) => deck.filter((id) => CARDS[id]?.tag === t).length;
        const top = Math.max(...Object.keys(cardsData.tags).map(count));
        expect(count(a.tags[0]), a.id).toBeGreaterThanOrEqual(top - 1);
      }
      seen.add([...deck].sort().join(','));
    }
    expect(seen.size).toBe(archData.list.length);
  });

  it('잠긴 카드는 넣지 않음(처음 해금 상태)', () => {
    const open = ALL.filter((id) => !RULES.lockedByDefault.includes(id));
    for (const a of archData.list) for (const id of archetypeDeck(CARDS, combosData.combos, RULES, open, a)) expect(open, a.id).toContain(id);
  });
});

describe('대사 초상화·폭발 그림', () => {
  it('모든 지역 보스·NPC·본부·주인공에 초상화 파일이 있음', () => {
    for (const n of mapData.nodes) {
      const id = (portraits.bosses as Record<string, string>)[n.id];
      expect(id, n.id).toBeDefined();
      expect(asset(`portraits/${id}.png`), id).toBe(true);
    }
    for (const id of Object.keys(npcData.npcs)) expect(asset(`portraits/${(portraits.npcs as Record<string, string>)[id] ?? portraits.npcFallback}.png`), id).toBe(true);
    for (const id of [portraits.hq, portraits.hero, portraits.bossFallback, portraits.npcFallback]) expect(asset(`portraits/${id}.png`), id).toBe(true);
    for (const l of Object.values(portraits.heroLines)) expect(l.length).toBeGreaterThan(0);
  });

  it('폭발 그림 프리셋은 있는 그림만 쓰고, 큐가 부르는 이름은 프리셋에 있음', () => {
    for (const [k, p] of Object.entries(bursts.presets)) {
      expect(p.chance, k).toBeLessThanOrEqual(1);
      for (const n of p.set) expect(asset(`fx_burst/burst_${n}.png`), `${k} ${n}`).toBe(true);
    }
    const all = (cues as { cues?: Record<string, { burst?: string }> }).cues ?? (cues as unknown as Record<string, { burst?: string }>);
    for (const [id, c] of Object.entries(all)) if (c && typeof c === 'object' && c.burst) expect(Object.keys(bursts.presets), id).toContain(c.burst);
    // 기존 폭발을 갈아엎지 않음: 동시 상한이 작고, 흔한 큰 폭발은 확률
    expect(bursts.cap).toBeLessThanOrEqual(10);
    expect(bursts.presets.large.chance).toBeLessThan(1);
  });
});

// 2026-12-23 마무리 리뷰에서 나온 데이터 실수가 다시 들어오지 않게
describe('마무리 리뷰 회귀 방지', () => {
  it('조합은 한 번에 낼 수 있는 장수(maxSelect) 안에서 만들어짐', () => {
    const max = (cardRules as { maxSelect: number }).maxSelect;
    for (const c of combosData.combos) expect(c.tags.length, c.id).toBeLessThanOrEqual(max);
  });

  it('카드 버프의 배율(op mul)은 더하는 비율(+0.15 = +15%) — 1을 넘으면 단위 실수', () => {
    const all = Object.entries(cardsData.cards as Record<string, { effect?: string; params?: Record<string, unknown>; extra?: { effect?: string; params?: Record<string, unknown> } }>);
    for (const [id, c] of all) {
      for (const e of [c, c.extra]) {
        if (e?.effect !== 'buff' || e.params?.op !== 'mul') continue;
        expect(Math.abs(Number(e.params.value)), id).toBeLessThanOrEqual(1);
      }
    }
  });

  it('그림 없는 새 카드는 빌린 그림을 따라가면 실제 파일에 닿음(손패에 ? 가 뜨지 않게)', () => {
    const cards = cardsData.cards as Record<string, { art?: string }>;
    for (const id of Object.keys(cards)) {
      let cur = id;
      for (let i = 0; i < 4 && !asset(`cards/${cur}.png`) && cards[cur]?.art; i++) cur = cards[cur]?.art ?? cur;
      expect(asset(`cards/${cur}.png`), `${id} → ${cur}`).toBe(true);
    }
  });

  it('보스 얼굴은 진행 순서로 7지역 이상 떨어져서만 다시 씀', () => {
    const order = mapData.nodes.map((n) => n.id);
    const faces = portraits.bosses as Record<string, string>;
    const seen = new Map<string, number>();
    order.forEach((id, i) => {
      const f = faces[id];
      if (!f) return;
      const prev = seen.get(f);
      if (prev !== undefined) expect(i - prev, `${f}: ${order[prev]} ↔ ${id}`).toBeGreaterThanOrEqual(7);
      seen.set(f, i);
    });
  });
});
