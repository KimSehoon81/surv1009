import { describe, expect, it } from 'vitest';
import skillsData from '../src/data/skills.json';
import timelinesData from '../src/data/timelines.json';
import controls from '../src/data/controls.json';
import { SkillSlots, type SkillDef } from '../src/core/skills';

const DEFS = skillsData.skills as Record<string, SkillDef>;
const make = () =>
  new SkillSlots(
    skillsData.slots.map((s) => ({ key: s.key, skillId: s.equip, locked: !s.unlocked, readyAtMs: 0 })),
    DEFS,
    skillsData.tp.max,
  );

describe('고급 스킬 데이터', () => {
  it('20종 메타데이터(슬롯마다 5개), Q·E·R·F 4슬롯(Q만 열림), 키는 controls.json에', () => {
    expect(Object.keys(DEFS)).toHaveLength(20);
    for (const k of ['Q', 'E', 'R', 'F']) expect(Object.values(DEFS).filter((d) => d.slot === k), k).toHaveLength(5);
    expect(skillsData.slots.map((s) => s.key)).toEqual(['Q', 'E', 'R', 'F']);
    expect(skillsData.slots.filter((s) => s.unlocked).map((s) => s.key)).toEqual(['Q']);
    const keys = controls.keys as Record<string, string[]>;
    for (const s of skillsData.slots) expect(keys[s.action], s.action).toEqual([s.key]);
    for (const d of Object.values(DEFS)) if (d.timeline) expect((timelinesData.timelines as Record<string, unknown>)[d.timeline], d.timeline).toBeDefined();
  });
});

describe('스킬 슬롯과 TP', () => {
  it('TP가 모자라면 거부, 차면 발동하고 TP 소모·쿨다운 시작', () => {
    const s = make();
    const cost = DEFS.AS03?.tpCost ?? 0;
    expect(s.cast(0, 0)).toEqual({ ok: false, reason: 'tp' });
    s.addTp(cost);
    expect(s.cast(0, 1000).ok).toBe(true);
    expect(s.tp).toBe(0);
    s.addTp(100);
    expect(s.cast(0, 2000)).toEqual({ ok: false, reason: 'cooldown' });
    expect(s.cooldownLeft(0, 1000 + (DEFS.AS03?.cooldownMs ?? 0) / 2)).toBeCloseTo(0.5);
    expect(s.cast(0, 1000 + (DEFS.AS03?.cooldownMs ?? 0)).ok).toBe(true);
  });

  it('TP는 0~최대로 자르고, 잠긴 슬롯·빈 슬롯·미구현 스킬은 발동하지 않는다', () => {
    const s = make();
    expect(s.addTp(999)).toBe(skillsData.tp.max);
    expect(s.addTp(-9999)).toBe(0);
    s.addTp(100);
    expect(s.cast(1, 0)).toEqual({ ok: false, reason: 'locked' });
    s.slots[1] = { key: 'E', skillId: null, locked: false, readyAtMs: 0 };
    expect(s.cast(1, 0)).toEqual({ ok: false, reason: 'empty' });
    // 12종 모두 연출이 생겨(D36) 미구현은 타임라인 없는 가짜 정의로 확인
    const fake = new SkillSlots([{ key: 'E', skillId: 'X', locked: false, readyAtMs: 0 }], { X: { name: 'x', slot: 'E', tpCost: 0, cooldownMs: 1 } }, 100);
    expect(fake.cast(0, 0)).toEqual({ ok: false, reason: 'unimplemented' });
  });
});

describe('쿨다운 단축(AS08)', () => {
  it('남은 쿨다운만 비율로 줄이고, 연출을 낸 스킬 자신은 빼고, 준비된 슬롯은 그대로', () => {
    const k = make();
    const [q, e, r] = k.slots;
    if (!q || !e || !r) throw new Error('slots');
    q.skillId = 'AS03';
    q.readyAtMs = 10_000;
    e.skillId = 'AS05';
    e.readyAtMs = 500;
    r.skillId = 'AS08';
    r.readyAtMs = 31_000;
    k.cutCooldowns(0.3, 1000, DEFS.AS08?.timeline);
    expect(q.readyAtMs).toBeCloseTo(1000 + 9000 * 0.7);
    expect(e.readyAtMs).toBe(500);
    expect(r.readyAtMs).toBe(31_000);
  });
});
