import type * as Phaser from 'phaser';

// 진격 표시: 지금 위치 → 다음 목표를 잇는 완만한 곡선 화살표 하나(작전지도·미션 클리어 지도 공용).
// 점령 순서대로 모든 곳을 잇던 선은 날짜순 경로가 반도를 오가며 엇갈려 지저분해서 그리지 않는다.

interface P {
  x: number;
  y: number;
}

function curve(a: P, b: P, bend: number, n: number): P[] {
  const mx = (a.x + b.x) / 2;
  const my = (a.y + b.y) / 2;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  // 늘 같은 쪽(진행 방향 왼쪽)으로 휨
  const cx = mx - dy * bend;
  const cy = my + dx * bend;
  const pts: P[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const u = 1 - t;
    pts.push({ x: u * u * a.x + 2 * u * t * cx + t * t * b.x, y: u * u * a.y + 2 * u * t * cy + t * t * b.y });
  }
  return pts;
}

/** time = 흐름 애니메이션(ms). gap = 양 끝을 점 반지름만큼 비움, s = 크기 배율(작은 지도 0.6) */
export function drawAdvanceArrow(g: Phaser.GameObjects.Graphics, a: P, b: P, time: number, gap = 12, s = 1, color = 0xffd34d): void {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  if (len < gap * 2 + 4) return;
  const ux = (b.x - a.x) / len;
  const uy = (b.y - a.y) / len;
  const pts = curve({ x: a.x + ux * gap, y: a.y + uy * gap }, { x: b.x - ux * (gap + 4 * s), y: b.y - uy * (gap + 4 * s) }, 0.18, 24);
  // 어두운 테두리 + 밝은 선(지형 위에서도 또렷하게)
  g.lineStyle(5 * s, 0x14100a, 0.75).strokePoints(pts, false);
  g.lineStyle(2.5 * s, color, 0.9).strokePoints(pts, false);
  // 선을 따라 흐르는 밝은 점 3개(진격 방향)
  for (let k = 0; k < 3; k++) {
    const f = ((time / 1400 + k / 3) % 1) * (pts.length - 1);
    const p = pts[Math.floor(f)];
    if (p) g.fillStyle(0xfff6d0, 1).fillCircle(p.x, p.y, 1.8 * s);
  }
  // 화살촉: 마지막 구간 방향
  const p1 = pts[pts.length - 2] ?? pts[0];
  const p2 = pts[pts.length - 1];
  if (!p1 || !p2) return;
  const l = Math.hypot(p2.x - p1.x, p2.y - p1.y) || 1;
  const hx = (p2.x - p1.x) / l;
  const hy = (p2.y - p1.y) / l;
  const tip = { x: p2.x + hx * 6 * s, y: p2.y + hy * 6 * s };
  const w = 6 * s;
  const tri = [tip, { x: p2.x - hy * w - hx * 3 * s, y: p2.y + hx * w - hy * 3 * s }, { x: p2.x + hy * w - hx * 3 * s, y: p2.y - hx * w - hy * 3 * s }];
  g.fillStyle(0x14100a, 0.8).fillTriangle(tri[0]!.x + hx, tri[0]!.y + hy, tri[1]!.x - hx, tri[1]!.y - hy, tri[2]!.x - hx, tri[2]!.y - hy);
  g.fillStyle(color, 1).fillTriangle(tri[0]!.x, tri[0]!.y, tri[1]!.x, tri[1]!.y, tri[2]!.x, tri[2]!.y);
}
