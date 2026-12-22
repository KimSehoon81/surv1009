// 작전 방침(data/doctrines.json): 판마다 하나 고르는 얻고 잃는 보정. Phaser 없음
import type { StatMod } from './stats';

export interface DoctrineDef {
  id: string;
  name: string;
  desc: string;
  mods: StatMod[];
  tp?: number;
  seals?: number;
  /** 이 지역을 점령하면 열림 */
  unlock?: string;
}

/** 점령 기록으로 고를 수 있는 방침 */
export function availableDoctrines(list: readonly DoctrineDef[], captured: (stage: string) => boolean): DoctrineDef[] {
  return list.filter((d) => !d.unlock || captured(d.unlock));
}

/** 고른 id가 쓸 수 없으면 기본값 */
export function pickDoctrine(list: readonly DoctrineDef[], id: string | undefined, captured: (stage: string) => boolean, fallback: string): DoctrineDef | undefined {
  const open = availableDoctrines(list, captured);
  return open.find((d) => d.id === id) ?? open.find((d) => d.id === fallback) ?? open[0];
}
