// 카드 전술(2026-11-28): 카드 위력이 지역이 올라갈수록 함께 커지고(적 체력을 따라감), 연계·배수진으로 전략이 생긴다. Phaser 없음
//  - 연계: 바로 앞 성공 작전과 병과(태그)가 하나라도 겹치면 연계 +1(최대 chainMax). 연계 2부터 단계마다 피해 +bonus
//  - 배수진: 체력이 lastDitch 비율 아래면 카드 피해 +desperation
//  - 실패하거나 겹치는 병과 없이 성공하면 연계가 끊기거나 1부터 다시

export interface CardTacticsCfg {
  stageDamage: { base: number; perStage: number };
  chain: { bonus: number };
  desperation: { bonus: number };
}

export interface ChainState {
  tags: string[];
  count: number;
}

export const emptyChain = (): ChainState => ({ tags: [], count: 0 });

/** 판정 결과로 연계 갱신. tags = 이번 작전에 쓴 카드 병과(마이너스 제외) */
export function stepChain(st: ChainState, success: boolean, tags: readonly string[], max: number): ChainState {
  if (!success) return emptyChain();
  const uniq = [...new Set(tags)];
  if (uniq.length === 0) return st;
  const linked = st.count > 0 && uniq.some((t) => st.tags.includes(t));
  return { tags: uniq, count: linked ? Math.min(Math.max(1, Math.round(max)), st.count + 1) : 1 };
}

/** 지역(1~10)에 따른 카드 피해 배율: 적 체력이 지역마다 늘어나는 만큼 카드도 따라감 */
export function stageCardMul(stage: number, cfg: CardTacticsCfg): number {
  return cfg.stageDamage.base + cfg.stageDamage.perStage * (Math.max(1, Math.round(stage)) - 1);
}

export interface CardDamageInput {
  stage: number;
  chain: number;
  hpRatio: number;
  /** 플레이어 능력치: cardDamage(배율), chainBonus(연계 단계당 추가), lastDitch(배수진 체력 기준) */
  cardDamage: number;
  chainBonus: number;
  lastDitch: number;
}

/** 이번 카드 효과의 피해 배율과 그 내역(화면 표시용) */
export function cardDamageMul(i: CardDamageInput, cfg: CardTacticsCfg): { mul: number; chainBonus: number; desperate: boolean } {
  const chainBonus = Math.max(0, i.chain - 1) * (cfg.chain.bonus + i.chainBonus);
  const desperate = i.hpRatio > 0 && i.hpRatio < i.lastDitch;
  const mul = stageCardMul(i.stage, cfg) * i.cardDamage * (1 + chainBonus) * (desperate ? 1 + cfg.desperation.bonus : 1);
  return { mul, chainBonus, desperate };
}
