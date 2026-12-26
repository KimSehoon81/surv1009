import * as Phaser from 'phaser';
import cardUi from '../data/cardUi.json';
import cardsData from '../data/cards.json';
import { manifest } from '../assets/manifest';
import { parseColor } from '../core/feel';
import type { CardEvent, CardInstance } from '../core/cards';
import { LOGICAL_HEIGHT, LOGICAL_WIDTH } from '../config/display';
import { CARD_DATA, type CardSystem } from '../systems/cards';
import type { InputMap } from '../systems/input';
import { ART_RECT, FACE_H, FACE_W, cardBackKey, cardFaceKey, overlayKey } from './cardFace';
import { PIXEL_FONT } from './pixelFont';

const TAG_NAMES = cardsData.tags as Record<string, string>;
const COL = Object.fromEntries(Object.entries(cardUi.colors).map(([k, v]) => [k, parseColor(v)])) as Record<keyof typeof cardUi.colors, number>;
const FLIP = cardUi.flipMs;
import { prefs } from '../systems/prefs';
import { t } from '../i18n';
import { recolor, uiText } from './text';
import { lastDevice } from '../systems/pad';
import { buttonLabel } from './buttons';
import { CardTip } from './cardTip';
import cardTactics from '../data/cardTactics.json';

const TAG_COLORS = cardTactics.tagColors as Record<string, string>;
/** 거부 사유 → i18n card.reject.* (없으면 사유 그대로) */
const rejectText = (reason: string): string => (reason ? t(`card.reject.${reason}`) : '');

const text = (scene: Phaser.Scene, size: number, color = '#ffffff') =>
  scene.add.text(0, 0, '', uiText(size, color));

const comboName = (id: string | null | undefined) => CARD_DATA.combos.find((c) => c.id === id)?.name ?? '';
const cardName = (id: string) => CARD_DATA.cards[id]?.name ?? id;

/**
 * 손패 HUD(PRD §5.1·§11 v0.2): 카드 5장, 선택·추천, 최종 성공률 하나, OP·인장, 쿨다운·드로우, 마이너스 타이머,
 * 판정 뒤집기 연출, 작전판(Tab). 상태는 CardSystem(core)이 들고 여기서는 그리기·입력만.
 */
export class CardHud {
  /** 추천 조합 안내 줄(편의 옵션, 꺼도 Space 두 번은 그대로) */
  recommendHint = prefs().recommendHint;
  private readonly images = new Map<number, Phaser.GameObjects.Image>();
  private readonly labels = new Map<number, Phaser.GameObjects.BitmapText>();
  private readonly gfx: Phaser.GameObjects.Graphics;
  private readonly crack: Phaser.GameObjects.Image;
  private readonly info: Phaser.GameObjects.Text;
  private readonly opLabel: Phaser.GameObjects.Text;
  private readonly seals: Phaser.GameObjects.Image[] = [];
  private readonly toast: Phaser.GameObjects.Text;
  private readonly tip: Phaser.GameObjects.Text;
  private readonly cardTip: CardTip;
  /** 키·패드로 고른 카드의 설명을 잠깐(마우스는 올리면 늘) */
  private pickTip: { uid: number; until: number } | null = null;
  private hoverUid: number | null = null;
  /** 패드 카드 커서(방향 패드·오른쪽 스틱 좌우 + X, D43) */
  private cursor = 0;
  private toastUntil = 0;
  private readonly smokeGfx: Phaser.GameObjects.Graphics;
  private toastSetAt = -1;
  private readonly pendingToggles: { index: number; at: number }[] = [];

  /** 키·패드로 고른 카드: 설명을 1.8초 보여 줌 */
  private notePick(index: number, time: number): void {
    const c = this.cards.state.hand[index];
    if (c) this.pickTip = { uid: c.uid, until: time + 1800 };
  }

  /** 카드 선택 요청: 방해 지연이 있으면 대기열로 */
  private requestToggle(index: number, time: number): void {
    const delay = this.host.selectDelayMs();
    if (delay <= 0) this.cards.toggle(index);
    else this.pendingToggles.push({ index, at: time + delay });
  }
  private judgeView: Phaser.GameObjects.Container | null = null;
  private judgeKey = -1;
  private board: Phaser.GameObjects.Container | null = null;
  private readonly onPointer = (p: Phaser.Input.Pointer) => {
    if (p.rightButtonDown()) this.cards.submit(this.shiftDown(p), this.scene.time.now);
  };

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly cards: CardSystem,
    private readonly controls: InputMap,
    private readonly host: { pauseForBoard(on: boolean): void; canOpenBoard(): boolean; smoke(): number; noise(): boolean; selectDelayMs(): number; blizzard?(): boolean },
  ) {
    this.gfx = scene.add.graphics();
    // 포연(방해 a): 카드 위를 덮되 태그 아이콘·테두리는 가리지 않는다(PRD §5.4 v0.2)
    this.smokeGfx = scene.add.graphics().setDepth(5);
    this.crack = scene.add.image(0, 0, overlayKey(scene, 'overlay_crack')).setVisible(false).setAlpha(0.85);
    // 눈밭·물 위에서도 읽히게 어두운 테두리
    this.info = text(scene, 12).setOrigin(0.5, 1).setStroke('#0a0604', 3);
    this.opLabel = scene.add.text(0, 0, t('hud.opLabel'), { ...uiText(11, '#ffe8b0'), stroke: '#0a0604', strokeThickness: 3 }).setOrigin(0, 0.5);
    const sealKey = manifest.image('ui', 'seal', 32, 32).key;
    for (let i = 0; i < CARD_DATA.rules.maxSeals; i++) this.seals.push(scene.add.image(0, 0, sealKey).setScale(0.75));
    // 알림 줄은 손패 바로 위(위쪽은 대사·보스 막대 자리, 가운데는 전장)
    this.toast = text(scene, 15, cardUi.colors.success).setOrigin(0.5).setPosition(LOGICAL_WIDTH / 2, cardUi.toastY).setVisible(false);
    this.tip = text(scene, 12, '#e8dcc0').setOrigin(0.5, 1).setVisible(false).setBackgroundColor('#080604dd').setPadding(8, 5, 8, 5);
    this.cardTip = new CardTip(scene);
    // 알림 줄: 읽기 쉽게 어두운 바탕(작전 이름·카드 효과)
    this.toast.setBackgroundColor('#080604c8').setPadding(12, 5, 12, 5).setStroke('#050403', 3).setDepth(1065);
    scene.input.mouse?.disableContextMenu();
    scene.input.on('pointerdown', this.onPointer);
  }

  private shiftDown(p?: Phaser.Input.Pointer): boolean {
    return this.controls.isDown('modShift') || Boolean((p?.event as MouseEvent | undefined)?.shiftKey);
  }

  /** 카드 효과 알림(조합 스킬 이름 등). 실제 효과는 D09~D11 */
  showEffect(ev: CardEvent): void {
    let msg = '';
    if (ev.type === 'comboSkill') msg = `${comboName(ev.combo)}!`;
    else if (ev.type === 'cardEffect') {
      const desc = (CARD_DATA.cards[ev.card.id] as { desc?: string } | undefined)?.desc;
      msg = desc ? t('card.effectLine', { name: cardName(ev.card.id), desc }) : cardName(ev.card.id);
    }
    else if (ev.type === 'minusTriggered') {
      const desc = (CARD_DATA.cards[ev.card.id] as { desc?: string } | undefined)?.desc;
      msg = `${t('card.fired', { name: cardName(ev.card.id) })}${ev.mult > 1 ? ' ×2' : ''}${desc ? ` — ${desc}` : ''}`;
    }
    else if (ev.type === 'purified') msg = t('card.purified', { name: cardName(ev.card.id) });
    else if (ev.type === 'revealed') msg = t('card.revealed', { list: ev.cards.map((c) => cardName(c.id)).join(', ') });
    if (!msg) return;
    const bad = ev.type === 'minusTriggered' || (ev.type === 'revealed' && ev.cards.some((c) => CARD_DATA.cards[c.id]?.tag === 'minus'));
    this.showText(msg, bad ? cardUi.colors.minus : cardUi.colors.success);
  }

  /** 알림 한 줄. 같은 프레임에 이어 오면(카드 이름 → 효과 결과) 한 줄로 잇는다 */
  showText(msg: string, color: string = cardUi.colors.success): void {
    const now = this.scene.time.now;
    const joined = this.toast.visible && this.toastSetAt === now ? `${this.toast.text} · ${msg}` : msg;
    const fresh = !(this.toast.visible && this.toastSetAt === now);
    this.toast.setText(joined).setColor(color).setVisible(true);
    if (fresh) {
      // 쾅: 크게 나타났다 제자리로
      this.scene.tweens.killTweensOf(this.toast);
      this.toast.setScale(1.35).setAlpha(0.3);
      this.scene.tweens.add({ targets: this.toast, scale: 1, alpha: 1, duration: 170, ease: 'Back.Out' });
    }
    this.toastSetAt = now;
    // 긴 알림(마이너스 효과 설명 등)은 읽을 시간만큼 더 길게
    this.toastUntil = now + Math.min(3200, 1400 + Math.max(0, joined.length - 12) * 60);
  }

  update(time: number): void {
    this.handleInput(time);
    const hand = this.cards.state.hand;
    this.syncImages(hand);
    this.layout(hand, time);
    this.updateJudge(time);
    if (this.toast.visible && time > this.toastUntil) this.toast.setVisible(false);
  }

  private handleInput(time: number): void {
    const c = this.controls;
    if (c.justDown('opsBoard')) this.toggleBoard();
    if (this.board) {
      if (c.justDown('pause')) this.toggleBoard();
      return;
    }
    for (let i = 0; i < 5; i++) if (c.justDown(`cardSelect${i + 1}` as 'cardSelect1')) {
      this.requestToggle(i, time);
      this.notePick(i, time);
    }
    const n = Math.max(1, this.cards.state.hand.length);
    if (c.justDown('cardPrev')) {
      this.cursor = (this.cursor + n - 1) % n;
      this.notePick(this.cursor, time);
    }
    if (c.justDown('cardNext')) {
      this.cursor = (this.cursor + 1) % n;
      this.notePick(this.cursor, time);
    }
    this.cursor = Math.min(this.cursor, n - 1);
    if (c.justDown('cardToggle') && this.cards.state.hand.length > 0) this.requestToggle(this.cursor, time);
    // 통신 노이즈: 선택이 늦게 들어감(HUD 입력 대기열, 규칙은 그대로)
    while (this.pendingToggles.length > 0 && (this.pendingToggles[0]?.at ?? Infinity) <= time) {
      const t = this.pendingToggles.shift();
      if (t) this.cards.toggle(t.index);
    }
    if (c.justDown('cardSubmit')) this.cards.submit(this.shiftDown(), time);
    if (c.justDown('cardSealSubmit')) this.cards.submit(true, time);
    if (c.justDown('cardClear')) this.cards.clear();
  }

  private syncImages(hand: readonly CardInstance[]): void {
    const live = new Set(hand.map((c) => c.uid));
    for (const [uid, img] of this.images) {
      if (live.has(uid)) continue;
      img.destroy();
      if (this.hoverUid === uid) this.hoverUid = null;
      this.labels.get(uid)?.destroy();
      this.images.delete(uid);
      this.labels.delete(uid);
    }
    hand.forEach((card) => {
      if (this.images.has(card.uid)) return;
      const def = CARD_DATA.cards[card.id];
      if (!def) return;
      const img = this.scene.add.image(0, 0, cardFaceKey(this.scene, card.id, def)).setInteractive({ useHandCursor: true });
      img.on('pointerover', () => (this.hoverUid = card.uid));
      img.on('pointerout', () => {
        if (this.hoverUid === card.uid) this.hoverUid = null;
      });
      img.on('pointerdown', (p: Phaser.Input.Pointer) => {
        if (!p.leftButtonDown()) return;
        const i = this.cards.state.hand.findIndex((h) => h.uid === card.uid);
        if (i >= 0) this.requestToggle(i, this.scene.time.now);
      });
      this.images.set(card.uid, img);
      this.labels.set(card.uid, this.scene.add.bitmapText(0, 0, PIXEL_FONT, '', 7).setLetterSpacing(-1).setScale(2).setOrigin(0, 1));
    });
  }

  private layout(hand: readonly CardInstance[], time: number): void {
    const H = cardUi.hand;
    const n = hand.length;
    const total = n * FACE_W + Math.max(0, n - 1) * H.gap;
    const x0 = H.centerX - total / 2 + FACE_W / 2;
    const baseY = H.bottom - FACE_H / 2;
    const st = this.cards.state;
    const now = this.cards.env().nowMs;
    const pv = this.cards.preview(this.shiftDown());
    const g = this.gfx.clear();
    const smoke = this.host.smoke();
    const noise = this.host.noise();
    // 낼 수 없는 태그(통신 두절·악천후): 카드에 잠금 표시
    const blocked = new Set(this.cards.env().blockedTags ?? []);
    const sg = this.smokeGfx.clear();
    const coolLeft = Math.max(0, st.cooldownUntilMs - now);

    hand.forEach((card, i) => {
      const img = this.images.get(card.uid);
      const label = this.labels.get(card.uid);
      if (!img || !label) return;
      const sel = this.cards.selected.includes(card.uid);
      const x = x0 + i * (FACE_W + H.gap);
      const y = baseY - (sel ? H.lift : 0);
      // 뒤집힌 카드(방해): 뒷면 그림, 제출하면 공개
      // 혼탁 카드: 흉내 내는 일반 카드를 흐리게(고르려 하거나 척후 보고로 공개)
      const shownId = card.disguised && card.disguiseAs ? card.disguiseAs : card.id;
      const key = card.faceDown ? cardBackKey(this.scene) : cardFaceKey(this.scene, shownId, CARD_DATA.cards[shownId] as never);
      if (img.texture.key !== key) img.setTexture(key);
      // 눈보라: 손패 반투명(고르면 또렷)
      const snow = this.host.blizzard?.() && !sel ? 0.45 : 1;
      img.setPosition(Math.round(x), Math.round(y)).setVisible(true).setAlpha((coolLeft > 0 && !sel ? 0.6 : card.disguised ? 0.8 : 1) * snow);
      if (!card.faceDown && !card.disguised && blocked.has(CARD_DATA.cards[card.id]?.tag ?? '')) {
        const l = Math.round(x - FACE_W / 2);
        const t = Math.round(y - FACE_H / 2);
        sg.fillStyle(0x000000, 0.5).fillRect(l, t, FACE_W, FACE_H);
        sg.lineStyle(3, 0xff6050, 0.9).lineBetween(l + 8, t + 12, l + FACE_W - 8, t + FACE_H - 12).lineBetween(l + FACE_W - 8, t + 12, l + 8, t + FACE_H - 12);
      }
      if (card.disguised && !card.faceDown) {
        const l = Math.round(x - FACE_W / 2) + ART_RECT.x;
        const t = Math.round(y - FACE_H / 2) + ART_RECT.y;
        sg.fillStyle(0x6a6458, 0.28).fillRect(l, t, ART_RECT.w, ART_RECT.h);
      }
      label.setText(String(i + 1)).setPosition(Math.round(x - FACE_W / 2), Math.round(y - FACE_H / 2 - 1)).setTint(sel ? COL.select : 0xffffff);
      if (sel) g.lineStyle(2, COL.select, 1).strokeRect(Math.round(x - FACE_W / 2) - 1, Math.round(y - FACE_H / 2) - 1, FACE_W + 2, FACE_H + 2);
      // 패드 커서: 흰 테두리 + 아래 삼각형(선택 노란 테두리와 형태로도 구분)
      if (lastDevice() === 'pad' && i === this.cursor) {
        g.lineStyle(1, 0xffffff, 0.9).strokeRect(Math.round(x - FACE_W / 2) - 4, Math.round(y - FACE_H / 2) - 4, FACE_W + 8, FACE_H + 8);
        g.fillStyle(0xffffff, 0.95).fillTriangle(x - 5, y + FACE_H / 2 + 10, x + 5, y + FACE_H / 2 + 10, x, y + FACE_H / 2 + 5);
      }
      if (noise) {
        // 통신 노이즈: 그림 칸에 지직거리는 가로줄과 색 번짐(배지·별·테두리는 가리지 않음)
        const l = Math.round(x - FACE_W / 2) + ART_RECT.x;
        const t = Math.round(y - FACE_H / 2) + ART_RECT.y;
        for (let k = 0; k < 7; k++) {
          const yy = t + ((Math.floor(time / 60) * 13 + k * 11 + i * 7) % (ART_RECT.h - 2));
          sg.fillStyle(k % 2 ? 0xd0e0ff : 0x203040, 0.55).fillRect(l, yy, ART_RECT.w, 2);
        }
        sg.fillStyle(0xff40a0, 0.12).fillRect(l + 2, t, ART_RECT.w - 2, ART_RECT.h);
        sg.fillStyle(0x40e0ff, 0.12).fillRect(l - 1, t + 1, ART_RECT.w - 2, ART_RECT.h);
      }
      if (smoke > 0) {
        // 그림 칸만(별·테두리 제외), 덩어리 몇 개로 연기처럼
        const l = Math.round(x - FACE_W / 2) + ART_RECT.x;
        const t = Math.round(y - FACE_H / 2) + ART_RECT.y;
        sg.fillStyle(0x8a8478, smoke).fillRect(l, t, ART_RECT.w, ART_RECT.h);
        for (let k = 0; k < 3; k++) {
          const wob = Math.sin(time / 400 + i * 1.7 + k * 2.1) * 4;
          sg.fillStyle(0xb0aaa0, smoke * 0.6).fillCircle(l + 10 + k * 18 + wob, t + 20 + ((k * 23) % 40), 12);
        }
      }
      // 마이너스 카드: 12초 원형 타이머
      if (CARD_DATA.cards[card.id]?.tag === 'minus' && !card.disguised) {
        const k = Math.min(1, (now - card.drawnAtMs) / CARD_DATA.rules.minusLifeMs);
        g.lineStyle(3, COL.minus, 0.9).beginPath();
        g.arc(Math.round(x), Math.round(y), 14, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (1 - k), false).strokePath();
      }
    });

    // 툴팁: 마우스를 올린 카드의 이름·병과·효과(PRD §5.3.1)
    const pick = this.pickTip && time < this.pickTip.until ? this.pickTip.uid : null;
    const hoverId = this.hoverUid ?? pick;
    const hover = hoverId !== null ? hand.find((c) => c.uid === hoverId) : undefined;
    const hoverImg = hover ? this.images.get(hover.uid) : undefined;
    // 카드 설명 상자는 일반 카드에서만(아래 마지막 갈래), 나머지 경우는 숨김
    const rich = Boolean(hover && hoverImg && !hover.disguised && !hover.faceDown && smoke <= 0);
    if (!rich) this.cardTip.hide();
    if (hover && hoverImg && hover.disguised && !hover.faceDown) {
      this.tip.setText(t('card.tip.disguised', { name: cardName(hover.disguiseAs ?? hover.id) })).setPosition(hoverImg.x, hoverImg.y - FACE_H / 2 - 20).setVisible(true);
    } else if (hover && hoverImg && hover.faceDown) {
      this.tip.setText(t('card.tip.faceDown')).setPosition(hoverImg.x, hoverImg.y - FACE_H / 2 - 20).setVisible(true);
    } else if (hover && hoverImg && smoke > 0) {
      this.tip.setText(t('card.tip.smoke')).setPosition(hoverImg.x, hoverImg.y - FACE_H / 2 - 20).setVisible(true);
    } else if (hover && hoverImg) {
      const d = CARD_DATA.cards[hover.id] as { name: string; tag: string; grade?: string; desc?: string } | undefined;
      this.tip.setVisible(false);
      const meta = [TAG_NAMES[d?.tag ?? ''] ?? '', d?.grade ? t(`card.grade.${d.grade}`) : ''].filter(Boolean).join(' · ');
      this.cardTip.show(hoverImg.x, hoverImg.y - FACE_H / 2 - 40, d?.name ?? hover.id, meta, d?.desc ?? '', d?.tag === 'minus' ? cardUi.colors.minus : (TAG_COLORS[d?.tag ?? ''] ?? '#ffe14d'));
    } else this.tip.setVisible(false);

    // 실패 시 사라질 카드 미리 표시
    const loseImg = pv?.lose !== undefined ? this.images.get(pv.lose) : undefined;
    this.crack.setVisible(Boolean(loseImg));
    if (loseImg) this.crack.setPosition(loseImg.x, loseImg.y).setDepth(loseImg.depth + 1);

    // 안내 줄: 고른 카드 → 조합·성공률 하나 / 아무것도 안 고르면 추천
    // 들린 카드 위 번호(약 15px) 위에 안내 줄
    const top = baseY - FACE_H / 2 - H.lift - 18;
    const rej = this.cards.lastReject;
    const refused = rej && time - rej.atReal < 1000;
    recolor(this.info, refused ? cardUi.colors.minus : '#ffffff').setPosition(H.centerX, top);
    if (refused) {
      this.info.setText(rejectText(rej.reason));
    } else if (this.cards.judging) {
      this.info.setText(t('card.judgingDots'));
    } else if (pv) {
      if (pv.discardOnly) this.info.setText(t('card.minusDiscard', { n: CARD_DATA.rules.minusDiscardOp, key: buttonLabel('cardSubmit') }));
      else if (pv.chance) {
        const names = this.cards.selected.map((uid) => {
          const c = hand.find((h) => h.uid === uid);
          return c?.faceDown ? t('card.faceDown') : cardName(c?.id ?? '');
        });
        // 뒷면 카드가 섞이면 조합 이름도 숨김(제출하면 공개)
        const hiddenSel = this.cards.selected.some((uid) => hand.find((h) => h.uid === uid)?.faceDown);
        const what = hiddenSel ? t('card.withHidden') : pv.combo ? comboName(pv.combo) : names.length > 1 ? t('card.single') : (names[0] ?? '');
        const seal = this.shiftDown() ? ` ${t('card.sealTag')}` : '';
        this.info.setText(`${what} · ${t('card.rate', { pct: Math.round(pv.chance.final * 100) })}${seal}   ${t('card.submitHelp', { submit: buttonLabel('cardSubmit'), clear: buttonLabel('cardClear') })}`);
      } else this.info.setText(rejectText(pv.reason ?? ''));
    } else if (n > 0) {
      const a = this.cards.advice();
      this.info.setText(a && this.recommendHint ? t('card.recommend', { key: buttonLabel('cardSubmit'), name: a.combo ? comboName(a.combo) : cardName(hand.find((c) => c.uid === a.uids[0])?.id ?? ''), pct: Math.round(a.chance * 100) }) : '');
    } else this.info.setText('');
    // 포연: 수치 흐림
    if (smoke > 0) this.info.setText(this.info.text.replace(/\d+%/g, '??%'));

    // 쿨다운(손패 위 막대)·드로우 진행(손패 아래 막대)
    const left = H.centerX - Math.max(total, FACE_W * 5 + H.gap * 4) / 2;
    const width = Math.max(total, FACE_W * 5 + H.gap * 4);
    if (coolLeft > 0) {
      g.fillStyle(0x000000, 0.5).fillRect(left, H.bottom + 2, width, 4);
      g.fillStyle(0xd0c0a0, 1).fillRect(left, H.bottom + 2, Math.round((width * coolLeft) / CARD_DATA.rules.submitCooldownMs), 4);
    } else if (n < this.cards.env().handSize) {
      g.fillStyle(0x000000, 0.5).fillRect(left, H.bottom + 2, width, 3);
      g.fillStyle(0x7fd8ff, 1).fillRect(left, H.bottom + 2, Math.round((width * st.drawTimerMs) / CARD_DATA.rules.drawIntervalMs), 3);
    }

    // OP 게이지·인장(손패 왼쪽)
    const ox = left - 96;
    const oy = H.bottom - 30;
    this.opLabel.setPosition(ox, oy - 12);
    const need = this.cards.opForSeal;
    for (let i = 0; i < need; i++) {
      g.fillStyle(i < st.op ? 0xffd34d : 0x3a3020, 1).fillRect(ox + i * 8, oy, 6, 6);
    }
    this.seals.forEach((s, i) => s.setPosition(ox + 8 + i * 26, oy + 24).setAlpha(i < st.seals ? 1 : 0.25));
  }

  /** 판정 뒤집기(실시간 0.6초): 뒤집기 → 뒷면 → 긴장 → 결과 공개, 끝나면 결과 표시 후 사라짐 */
  private updateJudge(time: number): void {
    const j = this.cards.judging;
    if (!j) {
      this.judgeView?.destroy();
      this.judgeView = null;
      return;
    }
    if (!this.judgeView || this.judgeKey !== j.startReal) {
      this.judgeView?.destroy();
      this.judgeKey = j.startReal;
      const view = this.scene.add.container(LOGICAL_WIDTH / 2, LOGICAL_HEIGHT / 2 + 70);
      const n = j.judged.cards.length;
      j.judged.cards.forEach((c, i) => {
        const def = CARD_DATA.cards[c.id];
        const x = (i - (n - 1) / 2) * (FACE_W + 10);
        const img = this.scene.add.image(x, 0, def ? cardFaceKey(this.scene, c.id, def) : cardBackKey(this.scene)).setName(`card${c.uid}`);
        view.add(img);
      });
      const title = text(this.scene, 16).setOrigin(0.5).setPosition(0, -FACE_H / 2 - 16).setName('title');
      view.add(title);
      this.judgeView = view;
    }
    const el = (time - j.startReal) / this.cards.judgeMul;
    const view = this.judgeView;
    const title = view.getByName('title') as Phaser.GameObjects.Text;
    const cards = view.list.filter((o): o is Phaser.GameObjects.Image => o instanceof Phaser.GameObjects.Image);
    const t1 = FLIP.out;
    const t2 = t1 + FLIP.back;
    const t3 = t2 + FLIP.hold;
    const t4 = t3 + FLIP.reveal;
    const j2 = j;
    cards.forEach((img) => {
      const uid = Number(img.name.slice(4));
      const card = j2.judged.cards.find((c) => c.uid === uid);
      const def = card ? CARD_DATA.cards[card.id] : undefined;
      let sx = 1;
      if (el < t1) sx = 1 - el / t1;
      else if (el < t2) {
        img.setTexture(cardBackKey(this.scene));
        sx = (el - t1) / FLIP.back;
      } else if (el < t3) sx = 1;
      else if (el < t4) {
        const k = (el - t3) / FLIP.reveal;
        if (k < 0.5) sx = 1 - k * 2;
        else {
          if (card && def) img.setTexture(cardFaceKey(this.scene, card.id, def));
          sx = (k - 0.5) * 2;
        }
      }
      img.setScale(Math.max(0.02, sx), 1);
      if (el >= t4) {
        const lost = !j2.judged.success && j2.events.some((e) => e.type === 'lost' && e.card.uid === uid);
        if (j2.judged.success) img.setTintFill(el - t4 < 80 ? 0xffffff : COL.success).setAlpha(Math.max(0, 1 - (el - t4) / cardUi.resultMs));
        else if (lost) img.setTint(0x806050).setAlpha(Math.max(0, 1 - (el - t4) / cardUi.resultMs));
        else img.setAlpha(Math.max(0, 1 - (el - t4) / (cardUi.resultMs * 0.6)));
      } else if (t2 <= el && el < t3) {
        // 긴장: 살짝 떨림
        img.y = Math.round(Math.sin(el * 0.08) * 1.5);
      } else img.y = 0;
    });
    if (el < t4) title.setText(j.judged.seal ? t('card.sealOp') : `${Math.round(j.judged.chance.final * 100)}%`).setColor('#ffffff');
    else if (j.judged.success) title.setText(j.judged.combo ? `${comboName(j.judged.combo)}!` : t('card.success')).setColor(cardUi.colors.success);
    else {
      const op = j.events.find((e) => e.type === 'opGained');
      const seal = j.events.some((e) => e.type === 'sealGained');
      title.setText(seal ? t('card.failSeal') : op ? t('card.failOp', { n: op.type === 'opGained' ? op.op : '' }) : t('card.fail')).setColor('#e8dcc0');
    }
  }

  private toggleBoard(): void {
    if (this.board) {
      this.board.destroy();
      this.board = null;
      this.host.pauseForBoard(false);
      return;
    }
    if (!this.host.canOpenBoard()) return;
    this.host.pauseForBoard(true);
    const root = this.scene.add.container(0, 0);
    root.add(this.scene.add.rectangle(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT, 0x000000, 0.7).setOrigin(0));
    root.add(text(this.scene, 18, cardUi.colors.success).setText(t('card.board.title')).setPosition(80, 40));
    const recipes = CARD_DATA.combos.map((c) => `${c.name.padEnd(8, ' ')} ${c.tags.map((t) => TAG_NAMES[t] ?? t).join(' + ')}`).join('\n');
    root.add(text(this.scene, 12, '#e8dcc0').setText(t('card.board.recipes', { list: recipes })).setPosition(80, 76).setLineSpacing(4));
    const pv = this.cards.preview(false);
    const lines = pv?.chance
      ? [...pv.chance.terms.map((x) => `${t(`card.term.${x.key}`)}  ${x.value >= 0 ? '+' : ''}${Math.round(x.value * 100)}%p`), t('card.board.final', { pct: Math.round(pv.chance.final * 100), cap: Math.round(CARD_DATA.rules.cap * 100) })]
      : [t('card.board.pickHint')];
    const st = this.cards.state;
    const stats = st.stats;
    const rate = stats.submits > 0 ? Math.round((stats.successes / stats.submits) * 100) : 0;
    root.add(
      text(this.scene, 12, '#ffffff')
        .setText(
          [
            t('card.board.breakdown'),
            ...lines,
            '',
            t('card.board.op', { op: st.op, opMax: this.cards.opForSeal, seals: st.seals, sealMax: CARD_DATA.rules.maxSeals }),
            t('card.board.log', { submits: stats.submits, rate, streak: stats.longestFailStreak }),
            '',
            t('card.board.close', { key: buttonLabel('opsBoard') }),
          ].join('\n'),
        )
        .setPosition(540, 76)
        .setLineSpacing(4),
    );
    this.board = root;
  }

  get boardOpen(): boolean {
    return this.board !== null;
  }

  destroy(): void {
    this.scene.input.off('pointerdown', this.onPointer);
    this.cardTip.destroy();
    for (const img of this.images.values()) img.destroy();
    for (const l of this.labels.values()) l.destroy();
    this.images.clear();
    this.labels.clear();
    this.board?.destroy();
    this.judgeView?.destroy();
  }
}
