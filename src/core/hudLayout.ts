// 화면 가장자리 화살표 자리 잡기(HUD): 가운데에서 목표 쪽으로 그은 선 위에서, 글 판에 겹치지 않는 가장 먼 곳. Phaser 없음(테스트 대상)

export interface Box {
  l: number;
  t: number;
  r: number;
  b: number;
}

/**
 * (cx, cy)에서 (dx, dy) 방향으로 k만큼 나간 점이 판 안(padX·padY만큼 넓힌)에 들면, 그 판에 들어서기 직전까지 당긴 거리.
 * 가운데가 이미 판 안이면 그 판은 무시(당길 곳이 없음)
 */
export function clipRay(cx: number, cy: number, dx: number, dy: number, k: number, boxes: readonly Box[], padX = 0, padY = padX): number {
  let out = k;
  for (let pass = 0; pass <= boxes.length; pass++) {
    let hit = false;
    for (const b of boxes) {
      const [l, r, t, m] = [b.l - padX, b.r + padX, b.t - padY, b.b + padY];
      const x = cx + dx * out;
      const y = cy + dy * out;
      if (x <= l || x >= r || y <= t || y >= m) continue;
      const tx = dx > 0 ? (l - cx) / dx : dx < 0 ? (r - cx) / dx : -Infinity;
      const ty = dy > 0 ? (t - cy) / dy : dy < 0 ? (m - cy) / dy : -Infinity;
      const enter = Math.max(tx, ty);
      if (enter <= 0 || enter >= out) continue;
      out = enter;
      hit = true;
    }
    if (!hit) break;
  }
  return out;
}
