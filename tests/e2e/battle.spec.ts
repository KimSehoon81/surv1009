import { expect, test, type Page } from '@playwright/test';

// 전투 회귀 검사: 화면 시계 대신 headlessStep으로 직접 돌려 빠르고 늘 같은 결과(2026-12-26)
interface Pt {
  x: number;
  y: number;
}
interface Battle {
  invincible: boolean;
  clock: { timeMs: number };
  player: Pt & { hp: number; invulnUntilMs: number; sprite: { setPosition(x: number, y: number): void } };
  enemies: { alive: number; pool: { active: { setPosition(x: number, y: number): void }[] }; spawnAround(id: string, at: Pt & { radius: number }, now: number, force: boolean): unknown; update: (...a: unknown[]) => void };
  mines: { pool: { active: unknown[] }; place(x: number, y: number, m: object, now: number): void };
  hitPlayer(damage: number, x: number, y: number, kind: string): void;
  capture(x: number, y: number): void;
  retreat(to: 'map' | 'menu'): void;
  payload: { stage: string };
  lastStandUsed: number;
  progression: { isOpen: boolean };
  pickUpgrade(i: number): void;
  quests: { current: { phase: string; run: { step: number; done: boolean[] } | null; spots: Record<string, Pt> } | null; completed: string[] };
}
type Win = Window & { __game: { loop: { stop(): void; frame: number }; headlessStep(t: number, dt: number): void; scene: { getScene(k: string): unknown; isActive(k: string): boolean } }; step: (n?: number) => void; b: Battle };

/** 전투를 열고 소개 자막을 넘긴 뒤, 화면 시계를 멈추고 step(n)으로 한 칸씩 돌리게 준비 */
async function battle(page: Page, query: string): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`/?reset=1&seed=qa&battle=1&${query}`);
  await page.waitForFunction(() => Boolean((window as unknown as Partial<Win>).__game && ((window as unknown as Win).__game.scene.getScene('Battle') as Partial<Battle> | null)?.quests), null, { timeout: 30_000 });
  await page.evaluate(() => {
    const w = window as unknown as Win;
    w.__game.loop.stop();
    let now = performance.now();
    w.step = (n = 1) => {
      for (let i = 0; i < n; i++) {
        w.__game.loop.frame++; // 멈춘 화면 시계 대신(프레임 번호를 보는 입력 규칙이 실제와 같게)
        w.__game.headlessStep((now += 33.3), 33.3);
      }
    };
    (w.__game.scene.getScene('Hud') as { stageIntro?: { skip(): void } }).stageIntro?.skip();
    w.step(40);
    w.b = w.__game.scene.getScene('Battle') as unknown as Battle;
  });
  return errors;
}

test('구사일생 폭발로 적과 지뢰가 한꺼번에 사라져도 전투가 멈추지 않는다', async ({ page }) => {
  const errors = await battle(page, 'stage=S11');
  const r = await page.evaluate(() => {
    const { b, step } = window as unknown as Win;
    // 40명에게 둘러싸인 채, 적 목록을 도는 도중에 쓰러질 만큼 맞음
    // (먼저 처리되는 목록 끝의 박격포병이 공격을 준비할 때 맞는 것으로 침)
    for (let i = 0; i < 40; i++) b.enemies.spawnAround(i < 39 ? 'E01' : 'E03', { x: b.player.x, y: b.player.y, radius: 12 }, b.clock.timeMs, true);
    b.enemies.pool.active.forEach((e, i) => e.setPosition(b.player.x + Math.cos(i) * 90, b.player.y + Math.sin(i) * 90));
    step();
    const ready = () => Object.assign(b.player, { hp: 1, invulnUntilMs: 0 });
    ready();
    const update = b.enemies.update.bind(b.enemies);
    let hit = false;
    b.enemies.update = (...a) => {
      const hooks = a[5] as Record<string, unknown>;
      a[5] = {
        ...hooks,
        attackRate: () => {
          if (!hit) b.hitPlayer(9999, b.player.x + 5, b.player.y, 'fan');
          hit = true;
          return 1;
        },
      };
      update(...a);
    };
    const before = b.enemies.alive;
    step(6);
    b.enemies.update = update;
    const first = { hit, before, after: b.enemies.alive, used: b.lastStandUsed, hp: b.player.hp };
    // 지뢰 여러 개가 한꺼번에 터지는 중에 한 번 더
    step(90);
    b.lastStandUsed = 0;
    ready();
    for (let i = 0; i < 9; i++) b.mines.place(b.player.x + (i - 4) * 4, b.player.y + 3, { faction: 'enemy', armMs: 0, lifeMs: 9000, triggerRadius: 30, blastRadius: 60, radius: 60, damage: 99, scale: 1 }, b.clock.timeMs);
    step(6);
    return { first, mines: b.mines.pool.active.length, used: b.lastStandUsed, hp: b.player.hp };
  });
  expect(r.first.hit).toBe(true);
  expect(r.first.before).toBeGreaterThanOrEqual(40);
  expect(r.first.after).toBeLessThan(r.first.before);
  expect(r.first.used).toBe(1);
  expect(r.first.hp).toBeGreaterThan(0);
  expect(r.mines).toBeLessThan(9);
  expect(r.used).toBe(1);
  expect(r.hp).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test('C 질주는 첫 판에서도, 다음 지역·메인 메뉴를 거친 판에서도 된다', async ({ page }) => {
  const errors = await battle(page, 'stage=S11');
  const step = (n: number) => page.evaluate((k) => (window as unknown as Win).step(k), n);
  const active = (key: string) => page.evaluate((k) => (window as unknown as Win).__game.scene.isActive(k), key);
  /** 오른쪽으로 걸으며 C를 실제로 누름 → 1초 동안 간 거리 */
  const dash = async () => {
    await page.evaluate(() => ((window as unknown as Win).b.invincible = true));
    await page.keyboard.down('KeyD');
    await step(3);
    const x = () => page.evaluate(() => (window as unknown as Win).b.player.x);
    const from = await x();
    await page.keyboard.press('KeyC');
    await step(30);
    await page.keyboard.up('KeyD');
    return (await x()) - from;
  };
  /** 그 화면이 뜰 때까지 Enter */
  const enterUntil = async (key: string) => {
    for (let i = 0; i < 40 && !(await active(key)); i++) {
      await page.keyboard.press('Enter');
      await step(12);
      await page.waitForTimeout(30);
    }
    expect(await active(key), `${key} 화면`).toBe(true);
  };
  const intro = async () => {
    await expect.poll(async () => (await step(1), active('Hud')), { timeout: 15_000 }).toBe(true);
    await step(25);
    await page.keyboard.press('Enter');
    await step(60);
  };
  const walk = 120 * 1.2; // 걷기만 했을 때(약 120px)보다 확실히 멀리
  expect(await dash()).toBeGreaterThan(walk);
  // 한참 싸운 뒤 한 번 더 쓰고(재사용 대기 시각이 늦게 잡힘) 점령 → 다음 지역
  await page.evaluate(() => {
    const { b, step } = window as unknown as Win;
    while (b.clock.timeMs < 60_000) {
      step();
      if (b.progression.isOpen) b.pickUpgrade(0);
    }
  });
  expect(await dash()).toBeGreaterThan(walk);
  await page.evaluate(() => {
    const { b, step } = window as unknown as Win;
    b.capture(b.player.x, b.player.y);
    step(200);
  });
  await enterUntil('Prep');
  await enterUntil('Battle');
  await intro();
  expect(await page.evaluate(() => (window as unknown as Win).b.payload.stage)).toBe('S1');
  expect(await dash()).toBeGreaterThan(walk);
  // 메인 메뉴로 나갔다가 다시 출정
  await page.evaluate(() => (window as unknown as Win).b.retreat('menu'));
  await step(20);
  await enterUntil('Battle');
  await intro();
  expect(await dash()).toBeGreaterThan(walk);
  expect(errors).toEqual([]);
});

test('도움 요청을 들어주고 완수하면 성장 포인트가 저장된다', async ({ page }) => {
  const errors = await battle(page, 'stage=S1&quest=Q12');
  const r = await page.evaluate(() => {
    const { b, step } = window as unknown as Win;
    b.invincible = true;
    const at = (p: Pt) => b.player.sprite.setPosition(p.x, p.y);
    const phase = () => b.quests.current?.phase;
    for (let i = 0; i < 400 && phase() !== 'offer'; i++) step();
    const offered = phase();
    at(b.quests.current?.spots.giver as Pt);
    step(3);
    const accepted = phase();
    // 남은 목표(주황 화살표가 가리키는 곳)로 옮겨 다니며 끝까지
    const goals = () => (b.quests as unknown as { arrows(): (Pt & { kind: string })[] }).arrows().filter((a) => a.kind === 'quest');
    for (let i = 0; i < 4000 && phase() === 'active'; i++) {
      const g = goals()[0];
      if (g) at(g);
      step();
      if (b.progression.isOpen) b.pickUpgrade(0);
    }
    step(5);
    const save = JSON.parse(localStorage.getItem('amnok.save') ?? '{}') as { data?: unknown };
    const d = (save.data ?? save) as { web?: Record<string, { bonus?: number }>; quests?: Record<string, number> };
    return { offered, accepted, completed: b.quests.completed, web: d.web, quests: d.quests };
  });
  expect(r.offered).toBe('offer');
  expect(r.accepted).toBe('active');
  expect(r.completed).toEqual(['Q12']);
  expect(r.quests).toEqual({ Q12: 1 });
  expect(Object.values(r.web ?? {}).map((w) => w.bonus)).toEqual([1]);
  expect(errors).toEqual([]);
});
