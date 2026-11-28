import { describe, expect, it } from 'vitest';
import { cardDamageMul, emptyChain, stageCardMul, stepChain, type CardTacticsCfg } from '../src/core/cardTactics';
import tactics from '../src/data/cardTactics.json';
import scaling from '../src/data/scaling.json';
import upgrades from '../src/data/upgrades.json';
import levels from '../src/data/levels.json';
import stages from '../src/data/stages.json';
import music from '../src/data/music.json';
import sfx from '../src/data/sfx.json';
import ending from '../src/data/ending.json';
import enemies from '../src/data/enemies.json';

const CFG = tactics as unknown as CardTacticsCfg;

describe('카드 전술(core/cardTactics)', () => {
  it('연계: 같은 병과로 이어 성공하면 +1(최대까지), 겹침 없으면 1부터, 실패하면 끊김', () => {
    let c = stepChain(emptyChain(), true, ['artillery'], 3);
    expect(c.count).toBe(1);
    c = stepChain(c, true, ['artillery', 'air'], 3);
    expect(c.count).toBe(2);
    c = stepChain(c, true, ['air'], 3);
    expect(c.count).toBe(3);
    expect(stepChain(c, true, ['air'], 3).count).toBe(3);
    expect(stepChain(c, true, ['medical'], 3)).toEqual({ tags: ['medical'], count: 1 });
    expect(stepChain(c, false, ['air'], 3)).toEqual(emptyChain());
    // 마이너스뿐(병과 없음) 성공은 연계를 건드리지 않음
    expect(stepChain(c, true, [], 3)).toBe(c);
  });

  it('지역이 오를수록 카드 피해 배율이 적 체력 증가를 따라감', () => {
    expect(stageCardMul(1, CFG)).toBeCloseTo(CFG.stageDamage.base);
    const enemyHpGrowth = 1 + scaling.hpPerStage * 9;
    const cardGrowth = stageCardMul(10, CFG) / stageCardMul(1, CFG);
    expect(cardGrowth).toBeGreaterThan(enemyHpGrowth * 0.7);
    expect(stageCardMul(10, CFG)).toBeGreaterThan(stageCardMul(9, CFG));
  });

  it('피해 배율 = 지역 × 능력치 × (1 + 연계) × 배수진', () => {
    const base = { stage: 1, chain: 1, hpRatio: 1, cardDamage: 1, chainBonus: 0, lastDitch: 0.3 };
    const a = cardDamageMul(base, CFG);
    expect(a.mul).toBeCloseTo(CFG.stageDamage.base);
    expect(a.desperate).toBe(false);
    const chain3 = cardDamageMul({ ...base, chain: 3 }, CFG);
    expect(chain3.chainBonus).toBeCloseTo(2 * CFG.chain.bonus);
    expect(chain3.mul).toBeCloseTo(a.mul * (1 + 2 * CFG.chain.bonus));
    const low = cardDamageMul({ ...base, hpRatio: 0.2 }, CFG);
    expect(low.desperate).toBe(true);
    expect(low.mul).toBeCloseTo(a.mul * (1 + CFG.desperation.bonus));
    // 배수진 기준을 올리는 업그레이드(lastDitch 0.5)
    expect(cardDamageMul({ ...base, hpRatio: 0.45, lastDitch: 0.5 }, CFG).desperate).toBe(true);
    expect(cardDamageMul({ ...base, cardDamage: 1.4 }, CFG).mul).toBeCloseTo(a.mul * 1.4);
  });

  it('새 업그레이드의 능력치가 기본값·한계값을 가짐', () => {
    const base = levels.extraBaseStats as Record<string, number>;
    const lim = levels.statLimits as Record<string, number[]>;
    for (const id of ['card_power', 'chain_drill', 'last_ditch', 'card_echo', 'fail_supply']) {
      const u = upgrades.upgrades.find((x) => x.id === id);
      expect(u, id).toBeDefined();
      for (const m of u?.mods ?? []) {
        expect(base[m.stat], `${id}:${m.stat}`).toBeDefined();
        expect(lim[m.stat], `${id}:${m.stat}`).toBeDefined();
      }
    }
  });
});

describe('보스 음악·대사, 엔딩(2026-11-28)', () => {
  const S = stages.stages as Record<string, { bossBgm?: string; boss: { enemy: string }; bossLines?: { intro: string[]; reply: string; half: string; defeat: string } }>;
  it('지역마다 다른 보스 곡이 있고 sfx.json 트랙도 있음', () => {
    const names = Object.values(S).map((s) => s.bossBgm ?? '');
    expect(new Set(names).size).toBe(names.length);
    for (const n of names) {
      expect((music.songs as Record<string, unknown>)[n], n).toBeDefined();
      expect((sfx.bgm.tracks as Record<string, unknown>)[n], n).toBeDefined();
    }
  });

  it('보스마다 등장·무전·절반·쓰러짐 대사(너무 길지 않게)', () => {
    for (const [k, s] of Object.entries(S)) {
      const l = s.bossLines;
      expect(l, k).toBeDefined();
      expect(l?.intro.length, k).toBeGreaterThan(0);
      for (const line of [...(l?.intro ?? []), l?.reply ?? '', l?.half ?? '', l?.defeat ?? '']) {
        expect(line.length, `${k}: ${line}`).toBeGreaterThan(4);
        expect(line.length, `${k}: ${line}`).toBeLessThanOrEqual(60);
      }
      expect((enemies.enemies as Record<string, unknown>)[s.boss.enemy], k).toBeDefined();
    }
  });

  it('엔딩: 단락 여러 개 + 곡이 있음', () => {
    expect(ending.lines.length).toBeGreaterThanOrEqual(8);
    expect((music.songs as Record<string, unknown>)[ending.music]).toBeDefined();
    expect((sfx.bgm.tracks as Record<string, unknown>)[ending.music]).toBeDefined();
    for (const p of ending.lines) expect(p.split('\n').length).toBeLessThanOrEqual(3);
  });
});
