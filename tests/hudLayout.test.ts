import { describe, expect, it } from 'vitest';
import { clipRay, type Box } from '../src/core/hudLayout';

const C = { x: 480, y: 237 };
/** 각도 a로 테두리(20~940, 66~408)까지 나간 거리 */
const edge = (a: number) => Math.min(460 / Math.abs(Math.cos(a) || 1e-6), 171 / Math.abs(Math.sin(a) || 1e-6));
const inside = (b: Box, x: number, y: number, px: number, py: number) => x > b.l - px + 0.01 && x < b.r + px - 0.01 && y > b.t - py + 0.01 && y < b.b + py - 0.01;

describe('core/hudLayout 화살표 자리', () => {
  const panel: Box = { l: 0, t: 0, r: 332, b: 150 };
  const tip: Box = { l: 512, t: 0, r: 842, b: 134 };

  it('판이 없으면 테두리 그대로', () => {
    expect(clipRay(C.x, C.y, 1, 0, 460, [])).toBe(460);
  });

  it('어느 방향이든 판(여백 포함) 안에 놓이지 않고, 테두리보다 멀리 나가지 않음', () => {
    for (let i = 0; i < 360; i++) {
      const a = (i / 180) * Math.PI;
      const [dx, dy] = [Math.cos(a), Math.sin(a)];
      const k = clipRay(C.x, C.y, dx, dy, edge(a), [panel, tip], 40, 20);
      expect(k).toBeGreaterThan(0);
      expect(k).toBeLessThanOrEqual(edge(a) + 1e-9);
      for (const b of [panel, tip]) expect(inside(b, C.x + dx * k, C.y + dy * k, 40, 20), `${i}도`).toBe(false);
    }
  });

  it('판에 가리지 않는 방향은 당기지 않음', () => {
    const a = Math.PI / 3; // 오른쪽 아래
    expect(clipRay(C.x, C.y, Math.cos(a), Math.sin(a), edge(a), [panel, tip], 40, 20)).toBe(edge(a));
  });

  it('가운데가 판 안이면 그 판은 무시(당길 곳이 없음)', () => {
    expect(clipRay(C.x, C.y, 1, 0, 460, [{ l: 0, t: 0, r: 960, b: 540 }])).toBe(460);
  });
});
