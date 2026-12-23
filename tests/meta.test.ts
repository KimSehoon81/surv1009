import { describe, expect, it } from 'vitest';
import unlocksData from '../src/data/unlocks.json';
import metaData from '../src/data/meta.json';
import skillsData from '../src/data/skills.json';
import stagesData from '../src/data/stages.json';
import mapData from '../src/data/map.json';
import { applyCapture, buyStartUpgrade, nextCost, openSlots, runInit, type StartUpgradeDef, type UnlockEntry } from '../src/core/meta';
import { defaultSave, isValid, parseSave, serialize } from '../src/core/save';

const SCHED = unlocksData.stages as Record<string, UnlockEntry>;
const DEFS = metaData.startUpgrades as Record<string, StartUpgradeDef>;

describe('해금 스케줄', () => {
  it('날짜순 앞 9곳 점령마다 캐릭터 3명 → 30명, 슬롯 E·R·F는 2·4·7번째, 마지막(초산)은 엔딩', () => {
    let s = defaultSave();
    const order = mapData.nodes.map((n) => n.id);
    expect(order).toHaveLength(15);
    const slotsAt: string[][] = [];
    order.forEach((id, i) => {
      const r = applyCapture(s, id, { victory: true, timeSec: 800, merit: 100 }, SCHED);
      s = r.save;
      expect(r.unlocked.filter((u) => u.kind === 'char'), id).toHaveLength(i < 9 ? 3 : 0);
      slotsAt.push(openSlots(s));
    });
    expect(s.unlocks.chars).toHaveLength(30);
    expect(slotsAt[0]).toEqual(['Q']);
    expect(slotsAt[1]).toEqual(['Q', 'E']);
    expect(slotsAt[2]).toEqual(['Q', 'E']);
    expect(slotsAt[3]).toEqual(['Q', 'E', 'R']);
    expect(slotsAt[6]).toEqual(['Q', 'E', 'R', 'F']);
    expect(order[order.length - 1]).toBe('S10');
    expect((s.unlocks as { flags?: string[] }).flags).toContain('ending');
    // 고급 스킬 12종 모두 해금(시작 AS03 + 지역 보상)
    expect([...s.unlocks.skills].sort()).toEqual(Object.keys(skillsData.skills).sort());
    expect(isValid(parseSave(serialize(s)).data)).toBe(true);
  });

  it('해금은 처음 점령할 때만, 패배는 기록만', () => {
    const lose = applyCapture(defaultSave(), 'S11', { victory: false, timeSec: 300, merit: 20 }, SCHED);
    expect(lose.unlocked).toEqual([]);
    expect(lose.save.merit).toBe(20);
    const win = applyCapture(lose.save, 'S11', { victory: true, timeSec: 800, merit: 300 }, SCHED);
    expect(win.unlocked.map((u) => u.kind)).toEqual(['char', 'char', 'char', 'skill', 'skill', 'card']);
    const again = applyCapture(win.save, 'S11', { victory: true, timeSec: 700, merit: 300 }, SCHED);
    expect(again.unlocked).toEqual([]);
    expect(again.save.stages.S11).toMatchObject({ clears: 2, bestTimeSec: 700 });
  });

  it('스킬 해금 지역이 skills.json의 unlock 표기와 일치', () => {
    for (const [id, sk] of Object.entries(skillsData.skills)) {
      if (sk.unlock === '시작') continue;
      // 표기 = '<지역 이름> 점령'
      const name = sk.unlock.replace(/ 점령$/, '');
      const stage = Object.entries(stagesData.stages).find(([, v]) => v.name === name)?.[0] ?? '';
      expect(SCHED[stage]?.skills, `${id}: ${sk.unlock}`).toContain(id);
    }
  });
});

describe('스타팅 포인트', () => {
  it('비용만큼 전공을 쓰고 단계가 오르며, 최대 단계·전공 부족이면 거절', () => {
    let s = { ...defaultSave(), merit: 1000 };
    const c1 = nextCost(s, 'startLevel', DEFS) ?? 0;
    let r = buyStartUpgrade(s, 'startLevel', DEFS);
    expect(r.ok).toBe(true);
    if (r.ok) s = r.save;
    expect(s.merit).toBe(1000 - c1);
    for (let i = 1; i < DEFS.startLevel!.maxLevel; i++) {
      r = buyStartUpgrade({ ...s, merit: 10000 }, 'startLevel', DEFS);
      if (r.ok) s = r.save;
    }
    expect(s.startUpgrades.startLevel).toBe(DEFS.startLevel!.maxLevel);
    expect(buyStartUpgrade(s, 'startLevel', DEFS)).toEqual({ ok: false, error: 'max' });
    expect(buyStartUpgrade({ ...defaultSave(), merit: 10 }, 'startSeal', DEFS)).toEqual({ ok: false, error: 'merit' });
    expect(buyStartUpgrade(s, 'nope', DEFS)).toEqual({ ok: false, error: 'unknown' });
  });

  it('런 시작 상태는 runInit 한곳에서: 최대치 반영(능력치 강화는 값×단계), 강화 없으면 기본값', () => {
    expect(runInit(defaultSave(), DEFS)).toEqual({ level: 1, handSizeBonus: 0, seals: 0, weaponDamageMul: 0, tp: 0, sealOpReduction: 0, mods: [] });
    const maxed = { ...defaultSave(), startUpgrades: Object.fromEntries(Object.entries(DEFS).map(([k, d]) => [k, d.maxLevel])) };
    const r = runInit(maxed, DEFS);
    const { mods: _m, ...rest } = r;
    expect(rest.level).toBe(4);
    expect(rest.handSizeBonus).toBe(1);
    expect(rest.seals).toBe(1);
    expect(rest.weaponDamageMul).toBeCloseTo(0.45);
    expect(rest.tp).toBe(60);
    expect(rest.sealOpReduction).toBe(2);
    const hp = r.mods.find((m) => m.stat === 'hp');
    expect(hp?.value).toBe(50);
    expect(r.mods.find((m) => m.stat === 'cardDamage')?.value).toBeCloseTo(0.3);
    // 전공 포인트 쓸 곳: 전부 사는 데 10000 이상(점령 한 번 ≈ 500)
    const total = Object.values(DEFS).reduce((a, d) => a + d.costs.reduce((x, y) => x + y, 0), 0);
    expect(total).toBeGreaterThan(10000);
  });
});

describe('자동 장착(D29)', () => {
  it('열린 빈 슬롯에만 해금된 첫 스킬, 이미 고른 것·잠긴 슬롯은 그대로', async () => {
    const { autoEquip } = await import('../src/core/meta');
    const slot = (id: string) => ({ AS03: 'Q', AS01: 'Q', AS05: 'E', AS06: 'E', AS08: 'R' })[id];
    const r = autoEquip({ Q: 'AS03', E: null, R: null, F: null }, ['Q', 'E'], ['AS03', 'AS01', 'AS06', 'AS05', 'AS08'], slot);
    expect(r).toEqual({ Q: 'AS03', E: 'AS06', R: null, F: null });
    expect(autoEquip({ E: 'AS05' }, ['E'], ['AS06'], slot).E).toBe('AS05');
  });
});
