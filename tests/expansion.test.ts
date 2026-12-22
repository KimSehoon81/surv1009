import { describe, expect, it } from 'vitest';
import cardsData from '../src/data/cards.json';
import combosData from '../src/data/combos.json';
import skillsData from '../src/data/skills.json';
import unlocksData from '../src/data/unlocks.json';
import doctrineData from '../src/data/doctrines.json';
import { availableDoctrines, pickDoctrine, type DoctrineDef } from '../src/core/doctrine';
import { backfillUnlocks, type UnlockEntry } from '../src/core/meta';
import { defaultSave } from '../src/core/save';
import { recommendedDeck, validateDeck } from '../src/core/deckBuild';

const CARDS = cardsData.cards as Record<string, { tag: string; grade: string; art?: string }>;
const SCHED = unlocksData.stages as unknown as Record<string, UnlockEntry>;
const DOCS = doctrineData.list as DoctrineDef[];

describe('카드·조합·스킬·작전 방침 확장(2026-12-22)', () => {
  it('병과마다 카드가 최소 3장, 빌린 그림은 실제 카드 id', () => {
    const tags = Object.keys(cardsData.tags).filter((t) => t !== 'minus');
    for (const t of tags) expect(Object.values(CARDS).filter((c) => c.tag === t).length, t).toBeGreaterThanOrEqual(3);
    for (const [id, c] of Object.entries(CARDS)) if (c.art) expect(CARDS[c.art], `${id}.art`).toBeDefined();
  });

  it('조합 레시피가 서로 겹치지 않고, 쓰는 병과는 모두 있는 병과', () => {
    const keys = combosData.combos.map((c) => [...c.tags].sort().join('+'));
    expect(new Set(keys).size).toBe(keys.length);
    for (const c of combosData.combos) for (const t of c.tags) expect(cardsData.tags, `${c.id}:${t}`).toHaveProperty(t);
  });

  it('잠긴 카드·새 스킬은 모두 어느 지역 점령으로 열림', () => {
    const cardsUnlocked = new Set(Object.values(SCHED).flatMap((e) => e.cards));
    for (const id of cardsData.deckRules.lockedByDefault) expect(cardsUnlocked.has(id), id).toBe(true);
    const skillsUnlocked = new Set(Object.values(SCHED).flatMap((e) => e.skills));
    for (const [id, s] of Object.entries(skillsData.skills)) if (s.unlock !== '시작') expect(skillsUnlocked.has(id), id).toBe(true);
  });

  it('예전 세이브: 이미 점령한 지역의 새 해금을 채워 줌(두 번 해도 같음)', () => {
    const old = defaultSave();
    old.stages.S11 = { captured: true, clears: 1, bestTimeSec: 600 } as (typeof old.stages)[string];
    const a = backfillUnlocks(old, SCHED);
    expect(a.unlocks.skills).toContain('AS14');
    expect(backfillUnlocks(a, SCHED)).toBe(a);
    expect(backfillUnlocks(defaultSave(), SCHED).unlocks.skills).toEqual(['AS03']);
  });

  it('작전 방침: 처음엔 잠기지 않은 것만, 잠긴 id·없는 id는 기본값', () => {
    const none = () => false;
    const open = availableDoctrines(DOCS, none).map((d) => d.id);
    expect(open).toContain(doctrineData.default);
    expect(open.length).toBeGreaterThanOrEqual(3);
    expect(pickDoctrine(DOCS, 'allout', none, doctrineData.default)?.id).toBe(doctrineData.default);
    expect(pickDoctrine(DOCS, 'allout', () => true, doctrineData.default)?.id).toBe('allout');
    // 정석 운용 말고는 얻는 것과 잃는 것이 함께(음수 수정자가 하나 이상)
    for (const d of DOCS) if (d.id !== doctrineData.default) expect(d.mods.some((m) => m.value < 0), d.id).toBe(true);
  });

  it('모두 해금하면 추천 덱이 규칙에 맞음', () => {
    const all = Object.keys(CARDS);
    const rules = cardsData.deckRules as Parameters<typeof validateDeck>[2];
    const deck = recommendedDeck(CARDS as never, combosData.combos as never, rules, all);
    expect(validateDeck(deck, CARDS as never, rules, all)).toEqual([]);
  });
});
