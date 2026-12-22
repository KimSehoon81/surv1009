import { describe, expect, it } from 'vitest';
import { splitItem } from '../src/core/itemText';
import callout from '../src/data/callout.json';
import cardUi from '../src/data/cardUi.json';
import ko from '../src/i18n/ko.json';
import en from '../src/i18n/en.json';

describe('대사·아이템 알림(2026-12-22)', () => {
  it('보급품 이름(효과) → 이름 / 효과 두 줄', () => {
    expect(splitItem('구급 상자(체력 30% 회복)')).toEqual(['구급 상자', '체력 30% 회복']);
    expect(splitItem('무전기 (TP +45)')).toEqual(['무전기', 'TP +45']);
    expect(splitItem('작전 명령서')).toEqual(['작전 명령서', '']);
    for (const v of Object.values(ko.support.reward)) expect(splitItem(v)[1].length, v).toBeGreaterThan(0);
  });

  it('가장자리 배치: 대사는 왼쪽 위·아이템은 오른쪽, 알림 줄은 손패 위(가운데 전장을 비움)', () => {
    expect(callout.dialogue.x + callout.dialogue.width).toBeLessThanOrEqual(480);
    expect(callout.dialogue.y).toBeLessThan(120);
    expect(callout.item.width).toBeLessThanOrEqual(320);
    expect(cardUi.toastY).toBeGreaterThan(300);
    // 읽을 시간: 글자당 머무름이 있음, 타자는 빠르게
    expect(callout.dialogue.typeMs).toBeLessThanOrEqual(30);
    expect(callout.dialogue.perCharMs).toBeGreaterThan(0);
  });

  it('카드 등급 이름·효과 줄 문구가 두 언어에 있음', () => {
    for (const g of ['common', 'rare', 'legendary', 'minus']) {
      expect((ko.card.grade as Record<string, string>)[g], g).toBeTruthy();
      expect((en.card.grade as Record<string, string>)[g], g).toBeTruthy();
    }
    expect(ko.card.effectLine).toContain('{desc}');
  });
});
