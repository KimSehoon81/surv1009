import * as Phaser from 'phaser';
import feelData from '../data/feel.json';
import combat from '../data/combat.json';
import { playGlare, type GlareCfg } from '../ui/glare';
import levels from '../data/levels.json';
import upgradesData from '../data/upgrades.json';
import chestData from '../data/chest.json';
import { manifest } from '../assets/manifest';
import { parseColor } from '../core/feel';
import { describe as describeUpgrade, type Choice } from '../core/upgrades';
import { LOGICAL_HEIGHT, LOGICAL_WIDTH } from '../config/display';
import { InputMap, type InputAction } from '../systems/input';
import { PIXEL_FONT, ensurePixelFont } from '../ui/pixelFont';
import { CardHud } from '../ui/cardHud';
import { cardBackKey, cardFaceKey } from '../ui/cardFace';
import cardTactics from '../data/cardTactics.json';
import type { CardDef } from '../core/cards';
import { drawMiniMap, type MiniMap } from '../ui/koreaMap';
import mapData from '../data/map.json';
import { params } from '../config/params';
import { StageIntro } from '../ui/stageIntro';
import { DialogueLane, ItemLane, type Side } from '../ui/callout';
import charactersData from '../data/characters.json';
import { loadProfile } from '../systems/save';
import guideData from '../data/guide.json';
import skillsData from '../data/skills.json';
import cardsData from '../data/cards.json';
import combosData from '../data/combos.json';
import hudData from '../data/hud.json';
import type { Enemy } from '../entities/Enemy';
import { SkillHud } from '../ui/skillHud';
import type { CardEvent } from '../core/cards';
import type { BattleScene, OffscreenPoint } from './BattleScene';
import { QuestHud } from '../ui/questHud';
import { QUESTS } from '../systems/quests';
import { SceneKey } from './keys';
import { globalStep } from '../core/scaling';
import shopData from '../data/shop.json';
import { canBuy, remaining, type ShopItem } from '../core/shop';
import { panel, UI } from '../ui/widgets';
import { recolor, uiText } from '../ui/text';
import { clipRay, type Box } from '../core/hudLayout';
import { t } from '../i18n';
import { lastDevice } from '../systems/pad';
import { buttonLabel, hintVars, sealLabel } from '../ui/buttons';

const RARITY = upgradesData.rarity;
/** 화면 밖 관심 지점 화살표 색·크기 */
const POI: Record<OffscreenPoint['kind'], { color: number; size: number }> = {
  quest: { color: 0xffae42, size: 17 },
  fire: { color: 0xff7a30, size: 13 },
  outpost: { color: 0x7fd8ff, size: 14 },
  rush: { color: 0xff5a30, size: 16 },
  supply: { color: 0x6fd06f, size: 12 },
  airdrop: { color: 0x7fd8ff, size: 12 },
  chest: { color: 0xffd34d, size: 14 },
  npc: { color: 0xf4ecd8, size: 10 },
  boss: { color: 0xff4030, size: 14 },
};
const mmss = (sec: number): string => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
const PICK_KEYS: InputAction[] = ['levelPick1', 'levelPick2', 'levelPick3', 'levelPick4'];
const CARD_W = 200;
const CARD_H = 150;
const CARD_GAP = 16;
const BOSS_INTRO = feelData.bossIntro;
const SHOP_ITEMS = shopData.items as ShopItem[];
const SHOP_REJECT: Record<string, string> = { soldOut: 'hud.shop.soldOut', merit: 'hud.shop.noMerit', unknown: 'hud.shop.unknown' };

const textStyle = (size: number, color = '#ffffff'): Phaser.Types.GameObjects.Text.TextStyle => uiText(size, color);

/**
 * 전투 위에 겹쳐 도는 화면 고정 UI(PRD §11). 전투 카메라의 줌 펀치·흔들림을 받지 않는다.
 * 전투 상태는 BattleScene에서 읽기만 하고, 레벨업 선택만 BattleScene 메서드로 돌려준다.
 */
export class HudScene extends Phaser.Scene {
  private battle!: BattleScene;
  private controls!: InputMap;
  private lvNum!: Phaser.GameObjects.BitmapText;
  private lvShown = 0;
  private xpNum!: Phaser.GameObjects.BitmapText;
  private hpNum!: Phaser.GameObjects.Text;
  private xpBar!: Phaser.GameObjects.Graphics;
  private pauseMenu: PauseMenu | null = null;
  private bannerText!: Phaser.GameObjects.Text;
  private levelUp: Phaser.GameObjects.Container | null = null;
  private cardHud!: CardHud;
  private skillHud!: SkillHud;
  /** 예고(엘리트·방해·보스): 문구와 끝 시각(전투 시계) */
  private warnText!: Phaser.GameObjects.Text;
  private stepText!: Phaser.GameObjects.Text;
  /** 경과 시간(크게)과 이번 판 목표 한 줄(보스 출현 조건 → 보스 격파). 보스 예고가 뜨면 목표 줄은 경고·보스 이름표가 대신함 */
  private timerText!: Phaser.GameObjects.Text;
  private objText!: Phaser.GameObjects.Text;
  private warn: { msg: string; untilMs: number; boss: boolean; totalSec: number } | null = null;
  private edgeGfx!: Phaser.GameObjects.Graphics;
  private bossTitle!: Phaser.GameObjects.Text;
  private bossGfx!: Phaser.GameObjects.Graphics;
  private bossName!: Phaser.GameObjects.Text;
  private bossCard!: Phaser.GameObjects.Image;
  private bossInfo!: Phaser.GameObjects.Text;
  private bossJudge: { msg: string; color: string; untilReal: number } | null = null;
  private resultPanel: Phaser.GameObjects.Container | null = null;
  private hpBar!: Phaser.GameObjects.Graphics;
  private bossRateText!: Phaser.GameObjects.Text;
  /** 가이드 팁: 대기열, 지금 보이는 것의 끝 시각(실시간) */
  private guideText!: Phaser.GameObjects.Text;
  private readonly guideQueue: string[] = [];
  private guideUntil = 0;
  /** 안내 문구의 {submit}·{seal}·{skill}·{move}를 지금 장치(키보드·패드)의 버튼 이름으로 */
  private readonly onGuide = (text: string) =>
    this.guideQueue.push(
      text
        .replace(/\{submit\}/g, buttonLabel('cardSubmit'))
        .replace(/\{seal\}/g, sealLabel())
        .replace(/\{skill\}/g, buttonLabel('skillQ'))
        .replace(/\{move\}/g, lastDevice() === 'pad' ? t('buttons.leftStick') : lastDevice() === 'touch' ? t('touch.stick') : 'WASD')
        .replace(/\{sprint\}/g, buttonLabel('sprint')),
    );
  private readonly onWarn = (msg: string, inSec: number, kind?: string) => {
    this.warn = { msg, untilMs: this.battle.clock.timeMs + inSec * 1000, boss: kind === 'boss', totalSec: inSec };
    this.warnText.setColor(kind === 'boss' ? '#ff4030' : '#ff8060').setFontSize(kind === 'boss' ? 20 : 16);
  };
  /** 보스 등장 공통 연출: 이름 카드(모든 스테이지 같은 경로) */
  /** 업적 달성 배너(오른쪽 위, 카드 알림 줄과 따로): 차례로 2.6초씩 */
  private readonly achQueue: { name: string; reward: number }[] = [];
  private achBusyUntil = 0;
  private readonly onAchievement = (name: string, reward: number) => this.achQueue.push({ name, reward });

  private drawAchievement(time: number): void {
    if (time < this.achBusyUntil || this.achQueue.length === 0) return;
    const a = this.achQueue.shift();
    if (!a) return;
    const w = 260;
    const x = LOGICAL_WIDTH - w - 10;
    const y = 112;
    const box = this.add.container(LOGICAL_WIDTH + 10, y).setDepth(1050);
    box.add(this.add.rectangle(0, 0, w, 40, 0x1a1410, 0.92).setOrigin(0).setStrokeStyle(1, 0xffe14d, 0.9));
    box.add(this.add.text(10, 5, t('hud.achievement'), textStyle(11, '#ffe14d')));
    box.add(this.add.text(10, 20, `${a.name}${a.reward ? `   ${t('hud.meritPlus', { n: a.reward })}` : ''}`, textStyle(13, '#ffffff')));
    this.tweens.add({ targets: box, x, duration: 260, ease: 'Cubic.Out' });
    this.tweens.add({ targets: box, alpha: 0, delay: 2300, duration: 300, onComplete: () => box.destroy() });
    this.achBusyUntil = time + 2600;
  }

  /** 스킬 이름표(컷인 없는 스킬): 왼쪽에서 미끄러져 들어오는 청색 판 + 아이콘·이름, 0.9초 */
  private readonly onSkillCast = (ev: { name: string; icon: string; key: string }) => {
    // 사연 퀘스트 중에는 목표 판·대사 상자 아래로
    const y = this.battle.quests?.active ? hudData.quest.skillY : 150;
    const root = this.add.container(-260, y).setDepth(1090);
    const label = this.add.text(52, 0, ev.name, { ...uiText(20, '#ffffff'), stroke: '#06202c', strokeThickness: 4 }).setOrigin(0, 0.5);
    const w = Math.round(label.width) + 70;
    const g = this.add.graphics();
    g.fillStyle(0x06141c, 0.9).fillRect(0, -20, w, 40);
    g.fillStyle(0x7fd8ff, 1).fillRect(0, -20, w, 2).fillRect(0, 18, w, 2).fillRect(w, -20, 4, 40);
    g.fillStyle(0x2a88b8, 1).fillRect(w + 6, -20, 3, 40).fillRect(w + 11, -20, 2, 40);
    root.add(g);
    const iconKey = manifest.image('skills', ev.icon, 32, 32).key;
    if (this.textures.exists(iconKey)) root.add(this.add.image(26, 0, iconKey));
    root.add(label);
    if (ev.key) root.add(this.add.text(w - 8, -10, ev.key, uiText(11, '#7fd8ff')).setOrigin(1, 0.5));
    this.tweens.add({ targets: root, x: 0, duration: 140, ease: 'Cubic.Out' });
    this.tweens.add({ targets: root, x: -w - 30, alpha: 0, delay: 900, duration: 200, ease: 'Cubic.In', onComplete: () => root.destroy() });
  };

  /** 작전 판정 도장: 성공은 금색으로 크게 튀어나오고(작전 이름), 실패는 회색으로 짧게 흔들림 */
  private readonly onOpResult = (ev: { success: boolean; combo: string | null; card: string | null }) => {
    const x = LOGICAL_WIDTH / 2;
    const y = 196;
    if (!ev.success) {
      const fail = this.add.text(x, y, t('hud.op.fail'), { ...uiText(20, '#b8b0a0'), stroke: '#1a1410', strokeThickness: 5 }).setOrigin(0.5).setDepth(1080);
      this.takeStampSlot([fail]);
      this.tweens.add({ targets: fail, x: x + 4, duration: 40, yoyo: true, repeat: 3 });
      this.tweens.add({ targets: fail, alpha: 0, y: y + 10, delay: 520, duration: 260, onComplete: () => fail.destroy() });
      return;
    }
    const name = ev.combo
      ? ((combosData.combos as { id: string; name: string }[]).find((c) => c.id === ev.combo)?.name ?? '')
      : ((cardsData.cards as Record<string, { name: string }>)[ev.card ?? '']?.name ?? '');
    const big = this.add.text(x, y, t('hud.op.success'), { ...uiText(30, '#ffd34d'), stroke: '#4a2a00', strokeThickness: 7 }).setOrigin(0.5).setDepth(1080).setScale(2.2).setAlpha(0);
    const sub = this.add.text(x, y + 30, name, { ...uiText(16, '#fff4c0'), stroke: '#2a1400', strokeThickness: 4 }).setOrigin(0.5).setDepth(1080).setAlpha(0);
    this.takeStampSlot([big, sub]);
    this.tweens.add({ targets: big, scale: 1, alpha: 1, duration: 160, ease: 'Back.out' });
    this.tweens.add({ targets: sub, alpha: 1, duration: 140, delay: 120 });
    this.tweens.add({ targets: [big, sub], alpha: 0, y: '-=14', delay: 780, duration: 260, onComplete: () => (big.destroy(), sub.destroy()) });
  };

  /** 눈부심(기술 발동·작전 성공·고지 점령): 전장의 한 점(기본 = 주인공)에서 빛이 터짐. 점멸 강도 설정을 따름 */
  private readonly onGlare = (ev: { kind: string; delayMs?: number; x?: number; y?: number }) => {
    const cfg = (feelData.glare as unknown as Record<string, GlareCfg | undefined>)[ev.kind];
    if (!cfg || typeof cfg !== 'object') return;
    const fire = () => {
      const b = this.battle;
      if (!b.player) return;
      const cam = b.cameras.main;
      const wx = ev.x ?? b.player.x;
      const wy = ev.y ?? b.player.y - combat.bodyOffsetY;
      const sx = (wx - cam.midPoint.x) * cam.zoom + LOGICAL_WIDTH / 2;
      const sy = (wy - cam.midPoint.y) * cam.zoom + LOGICAL_HEIGHT / 2;
      playGlare(this, sx, sy, cfg, b.feel.intensity.flash);
    };
    if (ev.delayMs && ev.delayMs > 0) this.time.delayedCall(ev.delayMs, fire);
    else fire();
  };

  /** 카드 발사(작전 성공): 손패에서 카드가 솟아올라 → 주인공에게 내리꽂히며 병과 색 충격 고리. 조합은 카드가 부채꼴로 모였다 함께 */
  private readonly onCardLaunch = (ev: { ids: string[]; combo: boolean; chain: number }) => {
    const b = this.battle;
    if (!b.player) return;
    const cam = b.cameras.main;
    const tx = (b.player.x - cam.midPoint.x) * cam.zoom + LOGICAL_WIDTH / 2;
    const ty = (b.player.y - combat.bodyOffsetY - cam.midPoint.y) * cam.zoom + LOGICAL_HEIGHT / 2;
    const ids = ev.ids.slice(0, 3);
    const n = ids.length;
    const colors = cardTactics.tagColors as Record<string, string>;
    let ringColor = 0xffd34d;
    ids.forEach((id, i) => {
      const def = (cardsData.cards as unknown as Record<string, CardDef & { tag: string }>)[id];
      if (!def) return;
      ringColor = Phaser.Display.Color.HexStringToColor(colors[def.tag] ?? '#ffd34d').color;
      const off = i - (n - 1) / 2;
      const img = this.add.image(LOGICAL_WIDTH / 2 + off * 64, LOGICAL_HEIGHT - 60, cardFaceKey(this, id, def)).setScale(0.5).setDepth(1085);
      // 1) 솟아오름: 크게, 조합이면 부채꼴로 펼쳐짐
      this.tweens.add({ targets: img, x: LOGICAL_WIDTH / 2 + off * (ev.combo ? 84 : 0), y: LOGICAL_HEIGHT * 0.5, scale: ev.combo ? 0.85 : 1, angle: off * 10, duration: 200, ease: 'Back.Out' });
      // 2) 내리꽂기: 주인공 쪽으로 빨려 들며 작아짐(잔상)
      let ghostAt = 0;
      this.tweens.add({
        targets: img,
        x: tx,
        y: ty,
        scale: 0.12,
        angle: 0,
        alpha: 0.6,
        delay: 250,
        duration: 150,
        ease: 'Cubic.In',
        onUpdate: () => {
          const now = this.time.now;
          if (now < ghostAt) return;
          ghostAt = now + 24;
          const g = this.add.image(img.x, img.y, img.texture.key).setScale(img.scale).setAngle(img.angle).setAlpha(0.35).setDepth(1084).setBlendMode(Phaser.BlendModes.ADD);
          this.tweens.add({ targets: g, alpha: 0, scale: img.scale * 0.8, duration: 160, onComplete: () => g.destroy() });
        },
        onComplete: () => img.destroy(),
      });
    });
    // 3) 닿는 순간: 병과 색 충격 고리 두 겹(연계가 높을수록 크게)
    this.time.delayedCall(400, () => {
      const big = 1 + Math.max(0, ev.chain - 1) * 0.25 + (ev.combo ? 0.4 : 0);
      for (const [r, w, d] of [[150 * big, 5, 0], [95 * big, 3, 60]] as const) {
        const ring = this.add.circle(tx, ty + combat.bodyOffsetY * 0.6, 8, ringColor, 0).setStrokeStyle(w, ringColor, 1).setDepth(1083).setScale(1, 0.6);
        this.tweens.add({ targets: ring, radius: r, alpha: 0, delay: d, duration: 360, ease: 'Cubic.Out', onComplete: () => ring.destroy() });
      }
    });
  };

  /** 인물 대사(왼쪽 위)·아이템 알림(오른쪽): ui/callout — 화면 가운데를 가리지 않게 가장자리에 */
  private dialogue: DialogueLane | null = null;
  private items: ItemLane | null = null;
  private readonly onDialog = (d: { speaker: string; text: string; side: Side; now?: boolean; portrait?: string }) => {
    this.dialogue?.say(d.speaker, d.text, d.side, d.now === true, d.portrait);
  };
  private readonly onItem = (d: { title: string; desc?: string; color?: string }) => {
    this.items?.show(d.title, d.desc ?? '', d.color);
  };

  /** 사연 퀘스트 표시(목표 판·제목 띠·성에) */
  private questHud: QuestHud | null = null;
  private tipWrap = 0;
  /** 이때까지 안내 문구를 띄우지 않음(완수 도장과 겹치지 않게) */
  private hushUntil = 0;
  private readonly onQuest = (phase: 'accept' | 'complete' | 'fail' | 'end', id: string) => {
    const q = QUESTS.quests[id];
    if (!q) return;
    if (phase === 'accept') this.questHud?.accept(q.name, q.limitSec, QUESTS.points);
    else if (phase === 'complete') {
      this.questHud?.medal();
      // 도장과 훈장이 떠 있는 동안 안내 문구는 잠시 물러남
      this.hushUntil = this.time.now + hudData.quest.medal.holdMs + 600;
      // 도장이 걷힌 뒤 이야기 한 줄
      this.time.delayedCall(hudData.quest.medal.holdMs, () => !this.battle.result && this.questHud?.story(q.story));
    }
    else if (phase === 'fail') this.questHud?.hideBand(200);
  };

  private chainText: Phaser.GameObjects.Text | null = null;
  /** 연계 표시(손패 왼쪽, 인장 조각 위): 2단계부터 */
  private readonly onChain = (n: number, pct: number) => {
    this.chainText ??= this.add.text(222, 458, '', { ...uiText(14, '#ffe14d'), stroke: '#2a1400', strokeThickness: 4 }).setOrigin(0.5).setDepth(40);
    if (n < 2) {
      this.chainText.setVisible(false);
      return;
    }
    this.chainText.setText(t('hud.chain', { n, pct })).setVisible(true).setScale(1.6);
    this.tweens.add({ targets: this.chainText, scale: 1, duration: 260, ease: 'Back.Out' });
  };

  /** 컷인(F 궁극기): 0.3초 동안 화면 가운데 띠 + 스킬 이름이 실시간으로 지나감 */
  private readonly onCutIn = (name: string) => {
    const ms = skillsData.cutInMs;
    const band = this.add.rectangle(LOGICAL_WIDTH / 2, LOGICAL_HEIGHT * 0.42, LOGICAL_WIDTH, 64, 0x0a0806, 0.85).setDepth(1100);
    const stripe = this.add.rectangle(LOGICAL_WIDTH / 2, LOGICAL_HEIGHT * 0.42 - 30, LOGICAL_WIDTH, 3, 0xffe14d, 1).setDepth(1101);
    const label = this.add.text(-200, LOGICAL_HEIGHT * 0.42, name, { ...textStyle(30, '#ffe14d'), stroke: '#1a1410', strokeThickness: 4 }).setOrigin(0.5).setDepth(1102);
    this.tweens.add({ targets: label, x: LOGICAL_WIDTH / 2, duration: ms * 0.6, ease: 'Cubic.Out' });
    this.tweens.add({ targets: [band, stripe, label], alpha: 0, delay: ms, duration: 220, onComplete: () => [band, stripe, label].forEach((o) => o.destroy()) });
  };
  private readonly onBossSpawn = (e: Enemy) => {
    const name = this.battle.bossDisplayName(e.id);
    this.bossTitle.setText(t('hud.bossAppear', { name })).setVisible(true).setAlpha(0).setScale(1.3);
    this.tweens.add({ targets: this.bossTitle, alpha: 1, scale: 1, duration: 250, ease: 'Back.Out' });
    this.tweens.add({ targets: this.bossTitle, alpha: 0, delay: BOSS_INTRO.titleMs - 400, duration: 400, onComplete: () => this.bossTitle.setVisible(false) });
  };
  private readonly onBossJudged = (result: string) => {
    const until = this.time.now + 1600;
    if (result === 'success') this.bossJudge = { msg: t('hud.boss.opSuccess'), color: '#ff6050', untilReal: until };
    else this.bossJudge = { msg: t(result === 'cancel' ? 'hud.boss.opCancel' : 'hud.boss.opFail'), color: '#ffe14d', untilReal: until };
  };
  private readonly onResult = () => this.showResult();
  private readonly onCardEffect = (ev: CardEvent) => this.cardHud.showEffect(ev);
  private readonly onToast = (msg: string, color?: string) => this.cardHud.showText(msg, color);
  private levelUpOpenedAt = 0;
  /** 레벨업 패드 커서(←→ + A, D43)와 테두리 */
  private levelCursor = 0;
  private levelCursorGfx: Phaser.GameObjects.Graphics | null = null;
  private levelCardX: number[] = [];
  private readonly onLevelUp = (choices: Choice[]) => this.showLevelUp(choices);
  private readonly onLevelUpClosed = () => this.hideLevelUp();

  constructor() {
    super(SceneKey.Hud);
  }

  create(): void {
    this.battle = this.scene.get(SceneKey.Battle) as BattleScene;
    // 씬 재시작 때 지난 그리기 객체를 버림
    this.arrowGfx = null;
    // 지난 판의 글자 객체는 씬이 닫힐 때 파괴됨: 다시 쓰면 오류
    this.poiLabels.length = 0;
    this.chainText = null;
    this.dialogue = new DialogueLane(this, (cue) => this.battle.audio.play(cue));
    this.items = new ItemLane(this, (cue) => this.battle.audio.play(cue));
    this.snowGfx = null;
    this.resultPanel = null;
    this.resultMap = null;
    this.pauseMenu = null;
    this.lvShown = 0;
    this.lowHpGfx = null;
    this.stampObjs = [];
    this.levelUp = null;
    this.warn = null;
    this.shop = null;
    this.achQueue.length = 0;
    this.achBusyUntil = 0;
    this.guideQueue.length = 0;
    this.controls = new InputMap(this);
    ensurePixelFont(this);

    // 왼쪽 위 상태판(hud.json status): 레벨 배지 | XP 막대·숫자 / HP 막대·숫자 / 질주 게이지
    const st = hudData.status;
    const plate = this.add.graphics();
    plate.fillStyle(0x000000, st.panelAlpha).fillRect(st.x - 6, st.y - 5, st.barX + st.barW + 46 - st.x, st.badge.h + 10);
    plate.fillStyle(0x140e0a, 0.85).fillRect(st.x, st.y, st.badge.w, st.badge.h);
    plate.lineStyle(2, 0xc8a060, 1).strokeRect(st.x + 1, st.y + 1, st.badge.w - 2, st.badge.h - 2);
    this.add.bitmapText(st.x + st.badge.w / 2, st.y + 5, PIXEL_FONT, 'LV', 7).setOrigin(0.5, 0).setLetterSpacing(-1).setTint(0xc8a060);
    this.lvNum = this.add.bitmapText(st.x + st.badge.w / 2, st.y + 30, PIXEL_FONT, '1', 7).setOrigin(0.5).setLetterSpacing(-1).setScale(3).setTint(0xffe14d);
    this.add.bitmapText(st.barX - 26, st.xp.y + 1, PIXEL_FONT, 'XP', 7).setLetterSpacing(-1).setScale(2).setTint(parseColor(st.xp.color));
    this.xpNum = this.add.bitmapText(st.barX + st.barW + 4, st.xp.y + 1, PIXEL_FONT, '', 7).setLetterSpacing(-1).setTint(0xb8c8d0);
    this.xpBar = this.add.graphics();

    this.questHud = new QuestHud(this);
    const panel = { ...textStyle(16), align: 'center', backgroundColor: '#000000b0', padding: { x: 12, y: 8 } };
    this.bannerText = this.add.text(LOGICAL_WIDTH / 2, LOGICAL_HEIGHT / 2, '', panel).setOrigin(0.5).setVisible(false);

    this.cardHud = new CardHud(this, this.battle.cards, this.controls, {
      pauseForBoard: (on) => this.battle.setOpsBoard(on),
      canOpenBoard: () => this.battle.canOpenBoard(),
      // 포연: 40~70% 사이로 일렁임
      smoke: () => (this.battle.disruptions.has('smoke') ? 0.55 + 0.15 * Math.sin(this.time.now / 300) : 0),
      noise: () => this.battle.disruptions.has('noise'),
      blizzard: () => this.battle.disruptions.has('blizzard'),
      selectDelayMs: () => this.battle.selectDelayMs,
    });
    this.timerText = this.add.text(372, 0, '', { ...textStyle(15, '#ffffff'), stroke: '#1a1410', strokeThickness: 3 });
    this.stepText = this.add.text(428, 4, '', textStyle(11, '#b0a890'));
    this.objText = this.add.text(372, 21, '', { ...textStyle(12, '#ffe8b0'), stroke: '#1a1410', strokeThickness: 3 });
    this.showStageIntro();
    this.warnText = this.add.text(LOGICAL_WIDTH / 2, 66, '', { ...textStyle(16, '#ff8060'), stroke: '#1a1410', strokeThickness: 3 }).setOrigin(0.5).setVisible(false);
    this.bossGfx = this.add.graphics();
    this.edgeGfx = this.add.graphics();
    this.bossTitle = this.add
      .text(LOGICAL_WIDTH / 2, LOGICAL_HEIGHT * 0.36, '', { ...textStyle(26, '#ffd0c0'), stroke: '#1a1410', strokeThickness: 4, align: 'center' })
      .setOrigin(0.5)
      .setVisible(false);
    this.bossName = this.add.text(LOGICAL_WIDTH / 2, 30, '', { ...textStyle(12, '#ffd0c0'), stroke: '#1a1410', strokeThickness: 3 }).setOrigin(0.5, 1).setVisible(false);
    // 보스 공격 빈도(플레이어가 보스 등장 레벨을 넘겨 성장하면): 체력 막대 오른쪽 끝 위
    this.bossRateText = this.add.text(LOGICAL_WIDTH / 2 + 180, 30, '', { ...textStyle(11, '#ffb060'), stroke: '#1a1410', strokeThickness: 3 }).setOrigin(1, 1).setVisible(false);
    this.bossCard = this.add.image(LOGICAL_WIDTH / 2, 92, cardBackKey(this)).setVisible(false);
    this.bossInfo = this.add.text(LOGICAL_WIDTH / 2, 142, '', { ...textStyle(12, '#ffe14d'), stroke: '#1a1410', strokeThickness: 3 }).setOrigin(0.5).setVisible(false);
    this.hpBar = this.add.graphics();
    this.add.bitmapText(st.barX - 26, st.hp.y + 1, PIXEL_FONT, 'HP', 7).setLetterSpacing(-1).setScale(2).setTint(parseColor(st.hp.color));
    this.hpNum = this.add.text(st.barX + 4, st.hp.y + st.hp.h / 2, '', { ...uiText(11, '#ffffff'), stroke: '#0a0604', strokeThickness: 3 }).setOrigin(0, 0.5);
    this.sprintLabel = this.add.text(st.barX - 26, st.sprint.y + 2, '', { ...uiText(11, '#7fd8ff'), stroke: '#0a0604', strokeThickness: 3 }).setOrigin(0, 0.5);
    this.guideText = this.add
      .text(LOGICAL_WIDTH / 2, 120, '', { ...textStyle(14, '#ffe14d'), backgroundColor: '#000000c0', padding: { x: 10, y: 5 } })
      .setOrigin(0.5)
      .setVisible(false);
    this.battle.events.on('guide', this.onGuide);
    this.battle.events.on('warn', this.onWarn);
    this.battle.events.on('boss:spawn', this.onBossSpawn);
    this.battle.events.on('cutin', this.onCutIn);
    this.battle.events.on('glare', this.onGlare);
    this.battle.events.on('card:launch', this.onCardLaunch);
    this.battle.events.on('chain', this.onChain);
    this.battle.events.on('dialog', this.onDialog);
    this.battle.events.on('item', this.onItem);
    this.battle.events.on('skill:cast', this.onSkillCast);
    this.battle.events.on('op:result', this.onOpResult);
    this.battle.events.on('achievement', this.onAchievement);
    this.battle.events.on('shop:open', this.onShopOpen);
    this.battle.events.on('chest:open', this.onChestOpen);
    this.battle.events.on('stamp', this.onStamp);
    this.battle.events.on('quest', this.onQuest);
    this.battle.events.on('boss:judged', this.onBossJudged);
    this.battle.events.on('result', this.onResult);
    this.skillHud = new SkillHud(this, this.battle.skills, () => this.battle.clock.timeMs);
    this.battle.events.on('cards:effect', this.onCardEffect);
    this.battle.events.on('toast', this.onToast);
    this.battle.events.on('levelup', this.onLevelUp);
    this.battle.events.on('levelupClosed', this.onLevelUpClosed);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.battle.events.off('levelup', this.onLevelUp);
      this.battle.events.off('levelupClosed', this.onLevelUpClosed);
      this.battle.events.off('cards:effect', this.onCardEffect);
      this.battle.events.off('toast', this.onToast);
      this.battle.events.off('warn', this.onWarn);
      this.battle.events.off('boss:spawn', this.onBossSpawn);
      this.battle.events.off('cutin', this.onCutIn);
      this.battle.events.off('glare', this.onGlare);
      this.battle.events.off('card:launch', this.onCardLaunch);
      this.battle.events.off('chain', this.onChain);
      this.battle.events.off('dialog', this.onDialog);
      this.battle.events.off('item', this.onItem);
      this.dialogue?.destroy();
      this.items?.destroy();
      this.battle.events.off('skill:cast', this.onSkillCast);
      this.battle.events.off('op:result', this.onOpResult);
      this.battle.events.off('achievement', this.onAchievement);
      this.battle.events.off('shop:open', this.onShopOpen);
      this.battle.events.off('chest:open', this.onChestOpen);
      this.battle.events.off('stamp', this.onStamp);
      this.battle.events.off('quest', this.onQuest);
      this.questHud?.destroy();
      this.questHud = null;
      this.chest = null;
      this.stageIntro = null;
      this.battle.events.off('guide', this.onGuide);
      this.battle.events.off('boss:judged', this.onBossJudged);
      this.battle.events.off('result', this.onResult);
      this.cardHud.destroy();
      this.controls.destroy();
    });
    // 전투가 먼저 레벨업 창을 열어 둔 상태에서 HUD가 다시 시작된 경우
    const open = this.battle.progression?.choices;
    if (open) this.showLevelUp(open);
  }

  override update(time: number): void {
    const b = this.battle;
    if (!b.progression) return;
    if (this.stageIntro && !this.stageIntro.done && (this.controls.justDown('uiConfirm') || this.controls.justDown('uiBack'))) this.stageIntro.skip();
    this.drawXp();

    // 일시정지 메뉴(Esc·Start·창 벗어남): 계속하기 / 작전지도로 철수 / 메인 메뉴로 철수
    const paused = b.clock.hasScale('pause') && !b.run.defeated && !b.opsOpen && !b.result;
    if (paused && !this.pauseMenu) this.openPauseMenu();
    else if (!paused && this.pauseMenu) this.closePauseMenu();
    this.bannerText.setVisible(b.bannerMessage !== null).setText(b.bannerMessage ?? '');

    this.skillHud.update();
    this.drawHp();
    this.drawLowHp(time);
    this.drawQuest(time);
    this.drawGuide(time);
    this.drawWarn(time);
    this.drawBoss(time);
    this.drawDisruptorArrows(time);
    this.drawBlizzard(time);
    this.drawAchievement(time);
    if (this.resultPanel) {
      const enter = this.controls.justDown('redeploy');
      const toMap = this.controls.justDown('toMap');
      const retry = this.controls.justDown('retry');
      this.resultMap?.update(time);
      if (b.result?.ending && (enter || toMap)) b.toEnding();
      // 점령: Enter = 다음 지역 출정, R = 같은 지역 다시 / 전사: Enter·R = 다시 출정
      else if (enter && b.result?.record.victory && b.nextStage) b.toNextStage();
      else if (enter || retry) b.redeploy();
      else if (toMap) b.toMap();
    } else if (this.pauseMenu) this.updatePauseMenu();
    else if (this.shop) this.updateShop();
    else if (this.chest) this.updateChest(time);
    else if (this.levelUp) this.updateLevelUp(time);
    else this.cardHud.update(time);
    this.controls.endFrame();
  }

  private arrowGfx: Phaser.GameObjects.Graphics | null = null;
  private snowGfx: Phaser.GameObjects.Graphics | null = null;

  /** 눈보라(방해 a): 화면을 조금 어둡게 + 비스듬히 날리는 눈(실시간, 결정적 무늬) */
  private drawBlizzard(time: number): void {
    this.snowGfx ??= this.add.graphics().setDepth(-1);
    const g = this.snowGfx.clear();
    if (!this.battle.disruptions.has('blizzard')) return;
    g.fillStyle(0x0a1420, 0.28).fillRect(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT);
    for (let i = 0; i < 90; i++) {
      const sx = (i * 97.3) % LOGICAL_WIDTH;
      const sp = 60 + ((i * 37) % 50);
      const y = (((i * 53.7) % LOGICAL_HEIGHT) + (time / 1000) * sp) % LOGICAL_HEIGHT;
      const x = (sx - (time / 1000) * sp * 0.6 + LOGICAL_WIDTH * 4) % LOGICAL_WIDTH;
      g.fillStyle(0xffffff, 0.55 + 0.35 * ((i * 13) % 3) / 2).fillRect(Math.round(x), Math.round(y), 2, 2);
    }
  }

  /** 전공 상점 창(N03): 전투가 멈춘 동안 ↑↓·Enter·Esc, 클릭으로도 구매 */
  private shop: { root: Phaser.GameObjects.Container; rows: Phaser.GameObjects.Text[]; info: Phaser.GameObjects.Text; merit: Phaser.GameObjects.Text; index: number; note: string } | null = null;
  private readonly onShopOpen = () => this.openShop();

  private openShop(): void {
    this.shop?.root.destroy();
    const w = 440;
    const h = 22 * SHOP_ITEMS.length + 96;
    const x = Math.round((LOGICAL_WIDTH - w) / 2);
    const y = Math.round((LOGICAL_HEIGHT - h) / 2) - 20;
    const root = this.add.container(0, 0).setDepth(1000);
    root.add(this.add.rectangle(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT, 0x000000, 0.55).setOrigin(0));
    root.add(panel(this, x, y, w, h, t('hud.shop.title')));
    const merit = this.add.text(x + w - 10, y + 6, '', uiText(13, UI.hi)).setOrigin(1, 0);
    const rows = SHOP_ITEMS.map((_, i) => {
      const t = this.add.text(x + 14, y + 32 + i * 22, '', uiText(13)).setInteractive({ useHandCursor: true });
      t.on('pointerdown', () => {
        if (!this.shop) return;
        this.shop.index = i;
        this.buyFromShop();
      });
      return t;
    });
    const info = this.add.text(x + 14, y + h - 54, '', uiText(12, UI.text)).setWordWrapWidth(w - 28);
    const help = this.add.text(x + w / 2, y + h - 16, t('hud.shop.help', hintVars()), uiText(11, UI.dim)).setOrigin(0.5);
    root.add([merit, ...rows, info, help]);
    this.shop = { root, rows, info, merit, index: 0, note: '' };
    this.renderShop();
  }

  private renderShop(): void {
    const sh = this.shop;
    const st = this.battle.shopState;
    if (!sh || !st) return;
    sh.merit.setText(t('hud.merit', { n: st.merit }));
    SHOP_ITEMS.forEach((it, i) => {
      const left = remaining(st, it);
      const why = canBuy(st, it);
      const row = sh.rows[i];
      if (!row) return;
      row.setText(`${i === sh.index ? '▶' : '　'} ${it.name.padEnd(8, '　')}  ${t('hud.merit', { n: String(it.cost).padStart(3, ' ') })}  ${left > 0 ? t('hud.shop.left', { n: left }) : t('hud.shop.out')}`);
      row.setColor(i === sh.index ? UI.hi : why ? UI.dim : UI.text);
    });
    const cur = SHOP_ITEMS[sh.index];
    const why = cur ? canBuy(st, cur) : null;
    sh.info.setText(`${cur?.desc ?? ''}${why ? `  (${SHOP_REJECT[why]})` : ''}${sh.note ? `\n${sh.note}` : ''}`);
  }

  private buyFromShop(): void {
    const sh = this.shop;
    const it = sh ? SHOP_ITEMS[sh.index] : undefined;
    if (!sh || !it) return;
    const r = this.battle.buyShop(it.id);
    sh.note = r.ok ? t('hud.shop.bought', { name: it.name, n: it.cost }) : t(SHOP_REJECT[r.reason] ?? 'hud.shop.unknown');
    this.renderShop();
  }

  private updateShop(): void {
    const sh = this.shop;
    if (!sh) return;
    const c = this.controls;
    const n = SHOP_ITEMS.length;
    if (c.justDown('uiBack')) {
      sh.root.destroy();
      this.shop = null;
      this.battle.closeShop();
      return;
    }
    if (c.justDown('uiUp')) sh.index = (sh.index + n - 1) % n;
    else if (c.justDown('uiDown')) sh.index = (sh.index + 1) % n;
    else if (c.justDown('uiConfirm')) {
      this.buyFromShop();
      return;
    } else return;
    sh.note = '';
    this.renderShop();
  }

  /** 화면 밖 방해원: 가장자리 화살표(G6). 정보 카드로 위치를 밝히면 노랗게 강조 */
  private drawDisruptorArrows(time: number): void {
    this.arrowGfx ??= this.add.graphics();
    const g = this.arrowGfx.clear();
    const reveal = this.battle.clock.timeMs < this.battle.revealUntil;
    const alpha = 0.6 + 0.4 * Math.abs(Math.sin(time / 200));
    const list: { x: number; y: number; color: number; s: number; label?: string }[] = this.battle.disruptorsOffscreen().map((p) => ({ ...p, color: reveal ? 0xffe14d : 0xff6040, s: 9 }));
    // 화면 밖 관심 지점: 보급품·보물 상자·NPC·보스 — 색 + 짧은 글자로 무엇인지
    for (const p of this.battle.pointsOffscreen()) {
      const k = POI[p.kind];
      list.push({ x: p.x, y: p.y, color: k.color, s: k.size, label: p.label ?? t(`hud.poi.${p.kind}`) });
    }
    let used = 0;
    if (list.length === 0) {
      for (const tx of this.poiLabels) tx.setVisible(false);
      return;
    }
    // 화살표가 머무는 테두리: 위 HUD 줄·아래 손패를 피한 안쪽 사각형
    const box = { l: 20, r: LOGICAL_WIDTH - 20, t: 66, b: LOGICAL_HEIGHT - 132 };
    const cx = (box.l + box.r) / 2;
    const cy = (box.t + box.b) / 2;
    const boxes = this.textBoxes();
    for (const p of list) {
      const { color, s } = p;
      const a = Math.atan2(p.y - LOGICAL_HEIGHT / 2, p.x - LOGICAL_WIDTH / 2);
      const edge = Math.min((box.r - cx) / Math.abs(Math.cos(a) || 1e-6), (box.b - cy) / Math.abs(Math.sin(a) || 1e-6));
      // 사연 목표 판·대사·안내 문구·제목 띠와 글자가 겹치지 않게 그 앞까지 당김
      const k = clipRay(cx, cy, Math.cos(a), Math.sin(a), edge, boxes, p.label ? 46 : 18, 20);
      const x = cx + Math.cos(a) * k;
      const y = cy + Math.sin(a) * k;
      g.fillStyle(0x0a0604, 0.6).fillTriangle(
        x + Math.cos(a) * (s + 2),
        y + Math.sin(a) * (s + 2),
        x + Math.cos(a + 2.5) * (s + 2),
        y + Math.sin(a + 2.5) * (s + 2),
        x + Math.cos(a - 2.5) * (s + 2),
        y + Math.sin(a - 2.5) * (s + 2),
      );
      g.fillStyle(color, alpha).fillTriangle(
        x + Math.cos(a) * s,
        y + Math.sin(a) * s,
        x + Math.cos(a + 2.5) * s,
        y + Math.sin(a + 2.5) * s,
        x + Math.cos(a - 2.5) * s,
        y + Math.sin(a - 2.5) * s,
      );
      if (!p.label) continue;
      // 화살표 안쪽에 무엇인지 글자(보급·상자·NPC·보스)
      const tx = this.poiLabels[used] ?? this.poiLabels[this.poiLabels.push(this.add.text(0, 0, '', { ...uiText(11, '#ffffff'), stroke: '#0a0604', strokeThickness: 3 }).setOrigin(0.5)) - 1];
      used++;
      if (!tx) continue;
      recolor(tx, `#${color.toString(16).padStart(6, '0')}`)
        .setText(p.label)
        .setPosition(Math.round(x - Math.cos(a) * (s + 14)), Math.round(y - Math.sin(a) * (s + 10)))
        .setVisible(true);
    }
    for (let i = used; i < this.poiLabels.length; i++) this.poiLabels[i]?.setVisible(false);
  }

  private readonly poiLabels: Phaser.GameObjects.Text[] = [];

  /** 지금 떠 있는 글 판들이 덮는 자리(화살표가 비켜 갈 곳). 위쪽 판은 화면 위 끝까지, 띠는 아래 끝까지 */
  private textBoxes(): Box[] {
    const S = hudData.skills;
    // 오른쪽 위 고급 스킬 칸 넷
    const out: Box[] = [{ l: LOGICAL_WIDTH - S.right - 4 * (S.box + S.gap), t: 0, r: LOGICAL_WIDTH, b: S.top + S.box }];
    const q = this.questHud;
    if (q && q.bottom > 0) out.push({ l: 0, t: 0, r: q.right, b: q.bottom });
    if (q?.bandBox) out.push(q.bandBox);
    const d = this.dialogue?.bounds;
    if (d) out.push(d);
    // 손패 위 안내 줄(추천 작전)
    out.push({ l: LOGICAL_WIDTH / 2 - 150, t: LOGICAL_HEIGHT - 136, r: LOGICAL_WIDTH / 2 + 150, b: LOGICAL_HEIGHT });
    const g = this.guideText;
    if (g.visible) out.push({ l: g.x - g.width / 2, t: 0, r: g.x + g.width / 2, b: g.y + g.height / 2 });
    return out;
  }

  /** 보물 상자 열기(뱀서식): 빛살·금화·뚜껑 → 슬롯 아이콘이 돌다 하나씩 멈춤 → 계속 */
  private chest: {
    root: Phaser.GameObjects.Container;
    rays: Phaser.GameObjects.Graphics;
    lid: Phaser.GameObjects.Graphics;
    slots: { icon: Phaser.GameObjects.Image; frame: Phaser.GameObjects.Graphics; name: Phaser.GameObjects.Text; stopAt: number; stopped: boolean; choice: Choice; x: number }[];
    startReal: number;
    nextTick: number;
    prompt: Phaser.GameObjects.Text;
    done: boolean;
  } | null = null;

  private readonly onChestOpen = (p: { choices: Choice[]; merit: number }) => this.openChest(p.choices, p.merit);

  /** 연속 처치 칭호 도장: 크게 찍혔다가(기울어 튀어나옴) 사라짐 */
  /** 화면 가운데 도장 자리는 하나(콤보 칭호·다중 처치·작전 판정): 새 도장이 오면 앞의 것을 바로 치움 */
  private stampObjs: Phaser.GameObjects.Text[] = [];
  private takeStampSlot(objs: Phaser.GameObjects.Text[]): void {
    for (const o of this.stampObjs) {
      this.tweens.killTweensOf(o);
      o.destroy();
    }
    this.stampObjs = objs;
  }

  private readonly onStamp = (title: string, sub: string) => {
    const x = LOGICAL_WIDTH / 2;
    const big = this.add.text(x, 196, title, { ...uiText(34, '#ffd34d'), stroke: '#4a0a00', strokeThickness: 8 }).setOrigin(0.5).setAngle(-6).setScale(2.4).setAlpha(0);
    const small = this.add.text(x, 232, sub, { ...uiText(14, '#ffffff'), stroke: '#2a0a00', strokeThickness: 4 }).setOrigin(0.5).setAlpha(0);
    this.takeStampSlot([big, small]);
    this.tweens.add({ targets: big, scale: 1, alpha: 1, duration: 220, ease: 'Back.out' });
    this.tweens.add({ targets: small, alpha: 1, duration: 200, delay: 150 });
    this.tweens.add({ targets: [big, small], alpha: 0, y: '-=20', duration: 400, delay: 1300, onComplete: () => (big.destroy(), small.destroy()) });
  };

  private openChest(choices: Choice[], merit: number): void {
    const now = this.time.now;
    const root = this.add.container(0, 0).setDepth(50);
    root.add(this.add.rectangle(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT, 0x08040a, 0.82).setOrigin(0));
    const rays = this.add.graphics();
    root.add(rays);
    const cx = LOGICAL_WIDTH / 2;
    // 상자 몸통(큰 도트) + 열리는 뚜껑
    const body = this.add.graphics({ x: cx, y: 190 });
    body.fillStyle(0x1a0e06, 1).fillRect(-46, -20, 92, 46);
    body.fillStyle(0x8a4e22, 1).fillRect(-43, -17, 86, 40);
    body.fillStyle(0xffd34d, 1).fillRect(-43, -17, 86, 5).fillRect(-30, -17, 6, 40).fillRect(24, -17, 6, 40).fillRect(-43, 18, 86, 5);
    body.fillStyle(0xfff4c0, 1).fillRect(-6, -14, 12, 12);
    const lid = this.add.graphics({ x: cx, y: 172 });
    lid.fillStyle(0x1a0e06, 1).fillRoundedRect(-46, -26, 92, 30, 12);
    lid.fillStyle(0xa85e2a, 1).fillRoundedRect(-43, -23, 86, 24, 10);
    lid.fillStyle(0xffd34d, 1).fillRect(-30, -23, 6, 24).fillRect(24, -23, 6, 24).fillRect(-43, -2, 86, 4);
    root.add([body, lid]);
    // 그림(sprites/treasure_chest·_open, P5)이 있으면 2배로: 닫힌 상자 → 뚜껑 열리는 순간 열린 상자로 바꾸며 통 튀기
    const closedKey = manifest.sprite('treasure_chest').key;
    const openKey = manifest.sprite('treasure_chest_open').key;
    if (this.textures.exists(closedKey) && this.textures.exists(openKey)) {
      body.setVisible(false);
      lid.setVisible(false);
      const pic = this.add.image(cx, 214, closedKey).setOrigin(0.5, 1).setScale(2);
      root.add(pic);
      this.time.delayedCall(150, () => {
        // 연타로 뚜껑이 열리기 전에 닫혔으면 이미 사라진 그림
        if (!pic.active) return;
        pic.setTexture(openKey);
        this.tweens.add({ targets: pic, scaleX: 2.3, scaleY: 1.8, duration: 90, yoyo: true });
      });
    } else this.tweens.add({ targets: lid, y: 130, angle: -14, duration: 380, ease: 'Back.out', delay: 150 });
    const title = this.add.text(cx, 64, t('hud.chest.title'), { ...uiText(30, '#ffd34d'), stroke: '#3a1206', strokeThickness: 6 }).setOrigin(0.5).setScale(0.4);
    this.tweens.add({ targets: title, scale: 1, duration: 300, ease: 'Back.out' });
    root.add(title);
    // 금화 튀기
    for (let i = 0; i < 26; i++) {
      const coin = this.add.rectangle(cx, 180, 4, 4, i % 3 ? 0xffd34d : 0xfff4c0);
      root.add(coin);
      const a = -Math.PI / 2 + (Math.random() - 0.5) * 1.6;
      const sp = 110 + Math.random() * 120;
      this.tweens.add({ targets: coin, x: cx + Math.cos(a) * sp, y: 180 + Math.sin(a) * sp + 60, alpha: 0, duration: 900 + Math.random() * 400, ease: 'Quad.out', delay: 200 });
    }
    // 슬롯: 받을 개수만큼 가로로
    const n = Math.max(1, choices.length);
    const gap = 112;
    const x0 = cx - ((n - 1) * gap) / 2;
    const icons = (upgradesData.upgrades as { icon: string }[]).map((u) => manifest.image('ui', u.icon, 32, 32).key).filter((k) => this.textures.exists(k));
    const slots = choices.map((c, i) => {
      const x = x0 + i * gap;
      const frame = this.add.graphics();
      frame.fillStyle(0x140c0a, 0.95).fillRect(x - 44, 262, 88, 88).lineStyle(2, 0x6a5a3a, 1).strokeRect(x - 44, 262, 88, 88);
      const icon = this.add.image(x, 306, icons[i % Math.max(1, icons.length)] ?? '__DEFAULT').setScale(2);
      const name = this.add.text(x, 360, '', { ...uiText(12, '#ffffff'), align: 'center', wordWrap: { width: 108 }, stroke: '#0a0604', strokeThickness: 3 }).setOrigin(0.5, 0);
      root.add([frame, icon, name]);
      return { icon, frame, name, stopAt: now + chestData.spinMs + i * chestData.stopGapMs, stopped: false, choice: c, x };
    });
    const prompt = this.add.text(cx, 470, '', { ...uiText(13, '#f4e4c8'), stroke: '#0a0604', strokeThickness: 3 }).setOrigin(0.5);
    root.add(prompt);
    root.add(this.add.text(cx, 228, t('hud.chest.merit', { n: merit }), { ...uiText(13, '#ffd34d'), stroke: '#0a0604', strokeThickness: 3 }).setOrigin(0.5));
    this.chest = { root, rays, lid, slots, startReal: now, nextTick: now, prompt, done: false };
  }

  private stopSlot(s: { icon: Phaser.GameObjects.Image; frame: Phaser.GameObjects.Graphics; name: Phaser.GameObjects.Text; stopped: boolean; choice: Choice; x: number }): void {
    s.stopped = true;
    const c = s.choice;
    const rc = RARITY.colors[c.rarity as keyof typeof RARITY.colors] ?? '#ffffff';
    s.icon.setTexture(manifest.image('ui', c.def.icon, 32, 32).key).setScale(2.6);
    this.tweens.add({ targets: s.icon, scale: 2, duration: 200, ease: 'Back.out' });
    s.frame.clear().fillStyle(0x140c0a, 0.95).fillRect(s.x - 44, 262, 88, 88).lineStyle(3, parseColor(rc), 1).strokeRect(s.x - 44, 262, 88, 88);
    s.name.setText(`${c.def.name}\n${describeUpgrade(c.def, c.mods)}`).setColor(rc);
    this.battle.audio.play(c.rarity === 'common' ? 'select' : 'judge_success');
  }

  private updateChest(time: number): void {
    const ch = this.chest;
    if (!ch) return;
    // 빛살: 상자 뒤에서 천천히 도는 금빛 부채꼴
    const g = ch.rays.clear();
    const cx = LOGICAL_WIDTH / 2;
    const rot = (time - ch.startReal) / 1400;
    for (let k = 0; k < 12; k++) {
      const a = rot + (k * Math.PI * 2) / 12;
      g.fillStyle(0xffd34d, 0.08).fillTriangle(cx, 175, cx + Math.cos(a) * 420, 175 + Math.sin(a) * 420, cx + Math.cos(a + 0.12) * 420, 175 + Math.sin(a + 0.12) * 420);
    }
    const icons = (upgradesData.upgrades as { icon: string }[]).map((u) => manifest.image('ui', u.icon, 32, 32).key).filter((k) => this.textures.exists(k));
    const spinning = ch.slots.filter((s) => !s.stopped);
    if (time >= ch.nextTick && spinning.length > 0 && icons.length > 0) {
      ch.nextTick = time + chestData.tickMs;
      for (const s of spinning) s.icon.setTexture(icons[Math.floor(Math.random() * icons.length)] ?? '__DEFAULT');
      this.battle.audio.play('card_select');
    }
    for (const s of spinning) if (time >= s.stopAt) this.stopSlot(s);
    const pressed = this.controls.justDown('uiConfirm') || this.controls.justDown('redeploy') || this.controls.justDown('cardSubmit') || this.controls.justDown('levelConfirm') || this.chestClicked;
    this.chestClicked = false;
    if (!ch.done && ch.slots.every((s) => s.stopped)) {
      ch.done = true;
      ch.prompt.setText(t('hud.chest.continue', hintVars()));
      this.battle.audio.play('judge_success');
      ch.root.list[0]?.setInteractive().on('pointerdown', () => (this.chestClicked = true));
    }
    if (pressed) {
      // 도는 중에 누르면 바로 모두 멈춤(성급한 사람용), 다 멈췄으면 닫기
      if (!ch.done) {
        for (const s of ch.slots) if (!s.stopped) this.stopSlot(s);
      } else {
        ch.root.destroy();
        this.chest = null;
        this.battle.closeChest();
      }
    }
  }

  private chestClicked = false;

  /** 좌상단 체력(Lv·경험치 아래) */
  private sprintLabel!: Phaser.GameObjects.Text;

  private lowHpGfx: Phaser.GameObjects.Graphics | null = null;

  /** 체력이 낮으면 화면 가장자리가 붉게 맥박(위험을 숫자보다 먼저 느끼게). 점멸 강도 설정을 따름 */
  private drawLowHp(time: number): void {
    const b = this.battle;
    const p = b.player;
    const L = feelData.lowHp;
    const on = p.hp > 0 && p.hp / p.maxHp < L.ratio && !b.result && !b.run.captured && b.feel.intensity.flash > 0;
    if (!on) {
      this.lowHpGfx?.setVisible(false);
      return;
    }
    this.lowHpGfx ??= this.add.graphics().setDepth(-2);
    const g = this.lowHpGfx.setVisible(true).clear();
    // 체력이 낮을수록 빠르고 진하게
    const danger = 1 - p.hp / p.maxHp / L.ratio;
    const pulse = 0.5 + 0.5 * Math.sin(time / (L.pulseMs * (1 - 0.4 * danger)) * Math.PI * 2);
    const a = ((L.alpha[0] ?? 0.1) + ((L.alpha[1] ?? 0.4) - (L.alpha[0] ?? 0.1)) * pulse) * b.feel.intensity.flash;
    const col = parseColor(L.color);
    for (let i = 0; i < 3; i++) {
      const t = Math.round((L.edgePx * (3 - i)) / 3) * 2;
      g.fillStyle(col, a / 3);
      g.fillRect(0, 0, LOGICAL_WIDTH, t).fillRect(0, LOGICAL_HEIGHT - t, LOGICAL_WIDTH, t).fillRect(0, t, t, LOGICAL_HEIGHT - 2 * t).fillRect(LOGICAL_WIDTH - t, t, t, LOGICAL_HEIGHT - 2 * t);
    }
  }

  private drawHp(): void {
    const p = this.battle.player;
    const g = this.hpBar.clear();
    const st = hudData.status;
    const x = st.barX;
    const y = st.hp.y;
    const w = st.barW;
    const h = st.hp.h;
    const k = Math.max(0, p.hp) / p.maxHp;
    const low = k <= st.hp.lowRatio;
    g.fillStyle(0x0a0806, 0.9).fillRect(x - 1, y - 1, w + 2, h + 2);
    g.fillStyle(parseColor(st.hp.back), 1).fillRect(x, y, w, h);
    g.fillStyle(parseColor(low ? st.hp.low : st.hp.color), 1).fillRect(x, y, Math.round(w * k), h);
    // 윗줄 밝은 띠(막대가 도톰해 보이게)
    g.fillStyle(0xffffff, 0.18).fillRect(x, y, Math.round(w * k), 2);
    this.hpNum.setText(`${Math.max(0, Math.ceil(p.hp))} / ${p.maxHp}`);
    // 질주 게이지(체력 아래): 차오르는 동안 흐린 청록, 준비되면 밝게 깜빡
    const s = this.battle.sprintGauge;
    const ready = s >= 1;
    // 터치는 버튼 글자가 곧 '질주'라 키 이름을 붙이지 않음
    this.sprintLabel.setText(lastDevice() === 'touch' ? buttonLabel('sprint') : t('hud.sprint', { key: buttonLabel('sprint') })).setAlpha(ready ? 1 : 0.6);
    const sx = Math.round(this.sprintLabel.x + this.sprintLabel.width + 6);
    const sy = st.sprint.y;
    g.fillStyle(0x0a0806, 0.9).fillRect(sx - 1, sy - 1, st.sprint.w + 2, st.sprint.h + 2);
    g.fillStyle(parseColor(ready ? st.sprint.ready : st.sprint.charging), ready ? 0.75 + 0.25 * Math.abs(Math.sin(this.time.now / 220)) : 1).fillRect(sx, sy, Math.round(st.sprint.w * s), st.sprint.h);
  }

  /** 가이드 팁 한 줄씩(대기열) */
  private drawGuide(time: number): void {
    if (this.battle.progression.isOpen || time < this.hushUntil) {
      if (this.guideText.visible && time < this.guideUntil) this.guideQueue.unshift(this.guideText.text.replace(/^▶ /, ''));
      this.guideText.setVisible(false);
      this.guideUntil = 0;
      return;
    }
    if (time < this.guideUntil) return;
    const next = this.guideQueue.shift();
    if (!next) {
      this.guideText.setVisible(false);
      return;
    }
    this.guideText.setText(`▶ ${next}`).setVisible(true).setAlpha(0);
    this.tweens.add({ targets: this.guideText, alpha: 1, duration: 200 });
    this.guideUntil = time + guideData.showMs;
    this.battle.audio.play('select');
  }

  /** 예고 문구 + 남은 초(마지막 3초는 깜빡임) */
  private drawWarn(time: number): void {
    const w = this.warn;
    const left = w ? (w.untilMs - this.battle.clock.timeMs) / 1000 : 0;
    this.edgeGfx.clear();
    if (!w || left <= 0) {
      this.warnText.setVisible(false);
      this.warn = null;
      return;
    }
    if (w.boss) {
      // 보스 경고: 화면 가장자리 붉은 맥동
      const [lo = 0.1, hi = 0.4] = BOSS_INTRO.edgeAlpha;
      const a = lo + (hi - lo) * Math.abs(Math.sin((time / BOSS_INTRO.pulseMs) * Math.PI));
      const t = BOSS_INTRO.edgePx;
      this.edgeGfx.lineStyle(t, parseColor(BOSS_INTRO.edgeColor), a).strokeRect(t / 2, t / 2, LOGICAL_WIDTH - t, LOGICAL_HEIGHT - t);
    }
    // 끝나기 직전만 깜박임(짧은 예고는 절반이 지난 뒤부터: 처음부터 깜박이면 읽을 틈이 없음)
    this.warnText.setText(`⚠ ${w.msg}  ${Math.ceil(left)}`).setVisible(left > Math.min(3, w.totalSec / 2) || Math.floor(time / 200) % 2 === 0);
  }

  /** 보스 체력바 + 작전 카드(충전·취소 게이지·판정 결과) */
  private drawBoss(time: number): void {
    const e: Enemy | null = this.battle.boss;
    const g = this.bossGfx.clear();
    const show = e !== null && e.alive;
    this.bossName.setVisible(show);
    this.bossRateText.setVisible(false);
    if (!show || !e) {
      this.bossCard.setVisible(false);
      this.bossInfo.setVisible(false);
      return;
    }
    const w = 360;
    const x = LOGICAL_WIDTH / 2 - w / 2;
    const y = 34;
    this.bossName.setText(this.battle.bossDisplayName(e.id));
    const rate = this.battle.bossRate;
    if (rate > 1) this.bossRateText.setText(t('hud.boss.rate', { pct: Math.round((rate - 1) * 100) })).setVisible(true);
    g.fillStyle(0x1a1410, 0.9).fillRect(x - 2, y - 2, w + 4, 10);
    g.fillStyle(0x3a1a14, 1).fillRect(x, y, w, 6);
    g.fillStyle(0xd84030, 1).fillRect(x, y, Math.round((w * Math.max(0, e.hp)) / e.maxHp), 6);
    const spec = e.atk.index >= 0 ? e.attacks[e.atk.index] : undefined;
    const charging = spec?.type === 'opCard' && e.atk.phase === 'windup';
    this.bossCard.setVisible(charging).setScale(0.5);
    if (charging && spec) {
      const k = 1 - Math.max(0, e.atk.phaseLeftMs) / Math.max(1, spec.windupMs ?? 1);
      const cancel = Math.min(1, e.atk.chargeDamage / (spec.cancelFrac ?? 1));
      // 충전(붉은 막대)·취소 게이지(금색 막대)
      g.fillStyle(0x1a1410, 0.9).fillRect(LOGICAL_WIDTH / 2 - 32, 128, 64, 10);
      g.fillStyle(0xff5040, 1).fillRect(LOGICAL_WIDTH / 2 - 31, 129, Math.round(62 * k), 3);
      g.fillStyle(0xffd040, 1).fillRect(LOGICAL_WIDTH / 2 - 31, 134, Math.round(62 * cancel), 3);
      this.bossCard.setAlpha(0.7 + 0.3 * Math.abs(Math.sin(time / 120)));
      this.bossInfo.setText(t('hud.boss.opCharge')).setColor(Math.floor(time / 130) % 2 ? '#ffe14d' : '#ff8040').setPosition(LOGICAL_WIDTH / 2, 150).setVisible(true);
    } else if (this.bossJudge && time < this.bossJudge.untilReal) {
      this.bossInfo.setText(this.bossJudge.msg).setColor(this.bossJudge.color).setPosition(LOGICAL_WIDTH / 2, 62).setVisible(true);
    } else this.bossInfo.setVisible(false);
  }

  /** 결과 화면(점령·전사): 기록·전공 포인트·팁, Enter 다시 출정 */
  private resultMap: MiniMap | null = null;

  private showResult(): void {
    const r = this.battle.result;
    if (!r || this.resultPanel) return;
    // 결과 판 위에 대사 상자가 겹치지 않게(대사 상자가 더 위층)
    this.dialogue?.clear();
    this.hideLevelUp();
    const rec = r.record;
    if (rec.victory && !r.ending && this.battle.nextStage) {
      this.showMissionClear();
      return;
    }
    const root = this.add.container(0, 0).setDepth(900);
    root.add(this.add.rectangle(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT, 0x000000, 0.7).setOrigin(0));
    const title = rec.victory ? t('hud.result.victory', { name: this.battle.stage.name }) : t('hud.result.defeat');
    root.add(this.add.text(LOGICAL_WIDTH / 2, 86, title, textStyle(26, rec.victory ? '#ffe14d' : '#ff8060')).setOrigin(0.5));
    const mm = Math.floor(rec.timeSec / 60);
    const ss = String(Math.floor(rec.timeSec % 60)).padStart(2, '0');
    const lines = [
      `${t('hud.result.summary', { time: `${mm}:${ss}`, level: rec.level, step: r.step, kills: rec.kills })}${rec.eliteKills > 0 ? t('hud.result.elite', { n: rec.eliteKills }) : ''}${rec.recruit ? `    ${t('hud.result.recruit')}` : ''}${r.threat > 0 ? `    ${t('hud.result.threat', { n: r.threat })}` : ''}`,
      `${t('hud.result.merit', { n: r.merit })}${rec.victory ? '' : `  ${t('hud.result.meritHalf')}`}`,
      this.masteryLine(),
      ...this.questLines(),
      '',
      t('hud.result.opsLog'),
      t('hud.result.opsLine', { submits: rec.submits, rate: r.rate, streak: rec.longestFailStreak, seals: rec.sealsUsed, residue: rec.residueDamage }),
    ];
    root.add(this.add.text(LOGICAL_WIDTH / 2, 140, lines.join('\n'), { ...textStyle(14, '#e8dcc0'), align: 'center', lineSpacing: 6 }).setOrigin(0.5, 0));
    if (r.tip) root.add(this.add.text(LOGICAL_WIDTH / 2, 320, t('hud.result.tip', { tip: r.tip }), { ...textStyle(13, '#7fd8ff'), align: 'center', wordWrap: { width: 640 } }).setOrigin(0.5, 0));
    // 새로 해금됨(첫 점령)
    if (r.unlocked.length > 0) {
      const chars = r.unlocked.filter((u) => u.kind === 'char').length;
      const names = r.unlocked
        .filter((u) => u.kind !== 'char')
        .map((u) =>
          u.kind === 'skill'
            ? t('hud.unlock.skill', { name: (skillsData.skills as Record<string, { name: string }>)[u.id]?.name ?? u.id })
            : u.kind === 'card'
              ? t('hud.unlock.card', { name: (cardsData.cards as Record<string, { name: string }>)[u.id]?.name ?? u.id })
              : u.kind === 'slot'
                ? t('hud.unlock.slot', { id: u.id })
                : t('hud.unlock.ending'),
        );
      const text = `${t('hud.unlock.title')}  ${[chars > 0 ? t('hud.unlock.chars', { n: chars }) : '', ...names].filter(Boolean).join(' · ')}`;
      root.add(this.add.text(LOGICAL_WIDTH / 2, 320, text, { ...textStyle(14, '#ffe14d'), align: 'center', wordWrap: { width: 700 } }).setOrigin(0.5, 0));
    }
    if (r.ending) {
      // 마지막 지역 점령: 엔딩으로(Enter·M 모두)
      const end = this.add.text(LOGICAL_WIDTH / 2, 400, t('hud.result.ending', { ok: buttonLabel('redeploy') }), textStyle(18, '#ffe14d')).setOrigin(0.5);
      end.setInteractive({ useHandCursor: true }).on('pointerdown', () => this.battle.toEnding());
      root.add(end);
    } else {
      const again = this.add.text(LOGICAL_WIDTH / 2 - 120, 400, t('hud.result.again', { ok: buttonLabel('redeploy') }), textStyle(16, '#ffffff')).setOrigin(0.5);
      again.setInteractive({ useHandCursor: true }).on('pointerdown', () => this.battle.redeploy());
      const map = this.add.text(LOGICAL_WIDTH / 2 + 120, 400, t('hud.result.map', { back: buttonLabel('toMap') }), textStyle(16, '#ffffff')).setOrigin(0.5);
      map.setInteractive({ useHandCursor: true }).on('pointerdown', () => this.battle.toMap());
      root.add([again, map]);
    }
    root.setAlpha(0);
    this.tweens.add({ targets: root, alpha: 1, duration: 300 });
    this.resultPanel = root;
  }

  /**
   * 미션 클리어(점령): 왼쪽에 작은 한반도 지도(방금 점령 → 다음 목표로 흐르는 진격 화살표),
   * 오른쪽에 기록, 아래에 '다음 목표'와 Enter 다음 지역 출정 · R 다시 · M 작전지도
   */
  private showMissionClear(): void {
    const r = this.battle.result;
    if (!r) return;
    this.dialogue?.clear();
    const rec = r.record;
    const root = this.add.container(0, 0).setDepth(900);
    root.add(this.add.rectangle(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT, 0x05080c, 0.84).setOrigin(0));
    const stageId = this.battle.payload.stage;
    const next = this.battle.nextStage;
    const nextNode = mapData.nodes.find((n) => n.id === next);
    const order = mapData.nodes.map((n) => n.id);
    root.add(this.add.text(LOGICAL_WIDTH / 2, 30, t('hud.result.missionClear'), { ...uiText(14, '#7fd8ff'), stroke: '#0a0604', strokeThickness: 3, letterSpacing: 4 }).setOrigin(0.5));
    root.add(this.add.text(LOGICAL_WIDTH / 2, 62, t('hud.result.victory', { name: this.battle.stage.name }), { ...uiText(28, '#ffd34d'), stroke: '#3a1206', strokeThickness: 6 }).setOrigin(0.5));
    const captured = new Set(Object.entries(loadProfile().stages).filter(([, s]) => s.captured).map(([id]) => id));
    captured.add(stageId);
    this.resultMap = drawMiniMap(this, root, { x: 70, y: 104, scale: 28 }, { captured, current: stageId, next });
    const mm = Math.floor(rec.timeSec / 60);
    const ss = String(Math.floor(rec.timeSec % 60)).padStart(2, '0');
    const right = 600;
    const lines = [
      t('hud.result.summary', { time: `${mm}:${ss}`, level: rec.level, step: r.step, kills: rec.kills }) + (rec.eliteKills > 0 ? t('hud.result.elite', { n: rec.eliteKills }) : ''),
      t('hud.result.merit', { n: r.merit }),
      this.masteryLine(),
      ...this.questLines(),
      '',
      t('hud.result.opsLog'),
      t('hud.result.opsLine', { submits: rec.submits, rate: r.rate, streak: rec.longestFailStreak, seals: rec.sealsUsed, residue: rec.residueDamage }),
    ];
    root.add(this.add.text(right, 112, lines.join('\n'), { ...uiText(13, '#e8dcc0'), align: 'center', lineSpacing: 6, wordWrap: { width: 560 } }).setOrigin(0.5, 0));
    if (r.unlocked.length > 0) {
      const chars = r.unlocked.filter((u) => u.kind === 'char').length;
      const names = r.unlocked
        .filter((u) => u.kind !== 'char')
        .map((u) =>
          u.kind === 'skill'
            ? t('hud.unlock.skill', { name: (skillsData.skills as Record<string, { name: string }>)[u.id]?.name ?? u.id })
            : u.kind === 'card'
              ? t('hud.unlock.card', { name: (cardsData.cards as Record<string, { name: string }>)[u.id]?.name ?? u.id })
              : u.kind === 'slot'
                ? t('hud.unlock.slot', { id: u.id })
                : t('hud.unlock.ending'),
        );
      const text = `${t('hud.unlock.title')}  ${[chars > 0 ? t('hud.unlock.chars', { n: chars }) : '', ...names].filter(Boolean).join(' · ')}`;
      root.add(this.add.text(right, 262, text, { ...uiText(13, '#ffe14d'), align: 'center', wordWrap: { width: 560 } }).setOrigin(0.5, 0));
    }
    // 다음 목표(크게) + 버튼
    if (nextNode) {
      const box = this.add.graphics();
      box.fillStyle(0x1a140a, 0.95).fillRect(right - 250, 318, 500, 64).lineStyle(2, 0xffd34d, 1).strokeRect(right - 250, 318, 500, 64);
      root.add(box);
      root.add(this.add.text(right, 334, t('hud.result.nextLabel'), uiText(12, '#b0a890')).setOrigin(0.5));
      root.add(
        this.add
          .text(right, 358, `${order.indexOf(nextNode.id) + 1}. ${nextNode.region} — ${nextNode.name}`, { ...uiText(18, '#ffd34d'), stroke: '#0a0604', strokeThickness: 3 })
          .setOrigin(0.5),
      );
    }
    const go = this.add.text(right, 412, t('hud.result.next', { key: buttonLabel('redeploy') }), { ...uiText(18, '#ffffff'), backgroundColor: '#3a6a2a', padding: { x: 14, y: 6 } }).setOrigin(0.5);
    go.setInteractive({ useHandCursor: true }).on('pointerdown', () => this.battle.toNextStage());
    this.tweens.add({ targets: go, scale: 1.06, duration: 520, yoyo: true, repeat: -1, ease: 'Sine.inOut' });
    const again = this.add.text(right - 110, 460, t('hud.result.retry', { key: buttonLabel('retry') }), uiText(14, '#e8dcc0')).setOrigin(0.5);
    again.setInteractive({ useHandCursor: true }).on('pointerdown', () => this.battle.redeploy());
    const map = this.add.text(right + 110, 460, t('hud.result.map', { back: buttonLabel('toMap') }), uiText(14, '#e8dcc0')).setOrigin(0.5);
    map.setInteractive({ useHandCursor: true }).on('pointerdown', () => this.battle.toMap());
    root.add([go, again, map]);
    root.setAlpha(0);
    this.tweens.add({ targets: root, alpha: 1, duration: 300 });
    this.resultPanel = root;
  }

  private drawXp(): void {
    const p = this.battle.progression;
    if (p.level !== this.lvShown) {
      // 레벨 숫자: 배지 안에 크게(세 자리는 없지만 두 자리는 한 단계 작게), 오를 때 통 튐
      this.lvNum.setText(String(p.level)).setScale(p.level >= 10 ? 2.5 : 3);
      if (this.lvShown > 0) this.tweens.add({ targets: this.lvNum, scale: this.lvNum.scale * 1.5, duration: 110, yoyo: true });
      this.lvShown = p.level;
    }
    const need = p.xpNeed;
    this.xpNum.setText(Number.isFinite(need) ? `${Math.floor(p.xpNow)}/${need}` : 'MAX');
    this.timerText.setText(mmss(this.battle.clock.timeMs / 1000));
    this.stepText.setText(t('hud.step', { n: globalStep(this.battle.enemies.stage, p.level) }));
    this.drawObjective();
    const g = this.xpBar.clear();
    const st = hudData.status;
    const x = st.barX;
    const y = st.xp.y;
    const w = st.barW;
    g.fillStyle(0x0a0806, 0.9).fillRect(x - 1, y - 1, w + 2, st.xp.h + 2);
    g.fillStyle(parseColor(st.xp.back), 1).fillRect(x, y, w, st.xp.h);
    g.fillStyle(parseColor(st.xp.color), 1).fillRect(x, y, Math.round(w * p.progress), st.xp.h);
  }

  /** 일시정지 메뉴: 철수 칸은 한 번 더 눌러야 확정(전사처럼 전공 절반 정산) */
  private openPauseMenu(): void {
    const b = this.battle;
    const cx = LOGICAL_WIDTH / 2;
    // 안내 문구(가이드)보다 위, 알림(1050)보다 아래
    const root = this.add.container(0, 0).setDepth(1040);
    root.add(this.add.rectangle(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT, 0x05080c, 0.8).setOrigin(0));
    // 뒤의 안내·카드 문구가 비치지 않게 메뉴 판
    const board = this.add.graphics();
    board.fillStyle(0x0c0a08, 0.97).fillRect(cx - 260, 56, 520, 388).lineStyle(2, 0x8a6a30, 1).strokeRect(cx - 260, 56, 520, 388);
    root.add(board);
    root.add(this.add.text(cx, 92, t('hud.paused'), { ...uiText(28, '#ffd34d'), stroke: '#3a1206', strokeThickness: 6 }).setOrigin(0.5));
    const sec = Math.floor(b.clock.timeMs / 1000);
    const time = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
    root.add(this.add.text(cx, 130, t('hud.pause.where', { name: b.stage.name, time }), uiText(13, '#b0a890')).setOrigin(0.5));
    const defs = [
      { text: t('hud.pause.resume'), run: () => b.resumeFromPause(), confirm: false },
      { text: t('hud.pause.map'), run: () => b.retreat('map'), confirm: true },
      { text: t('hud.pause.menu'), run: () => b.retreat('menu'), confirm: true },
    ];
    const items = defs.map((d, i) => {
      const y = 182 + i * 46;
      const box = this.add.graphics();
      const label = this.add.text(cx, y, d.text, uiText(16, '#c8bca0')).setOrigin(0.5);
      const zone = this.add.zone(cx, y, 320, 38).setInteractive({ useHandCursor: true });
      zone.on('pointerover', () => {
        const m = this.pauseMenu;
        if (m && m.sel !== i) {
          m.sel = i;
          m.armed = null;
          this.drawPauseMenu();
        }
      });
      zone.on('pointerdown', () => this.activatePause(i));
      root.add([box, label, zone]);
      return { box, label, y, ...d };
    });
    const warn = this.add.text(cx, 182 + 3 * 46 - 6, t('hud.pause.confirm'), uiText(13, '#ff8060')).setOrigin(0.5).setVisible(false);
    const owned = this.add.text(cx, 344, this.ownedSummary(), { ...uiText(12, '#e8dcc0'), align: 'center', wordWrap: { width: 620 } }).setOrigin(0.5, 0);
    const hint = t('hud.pause.hint', { up: buttonLabel('uiUp'), down: buttonLabel('uiDown'), ok: buttonLabel('uiConfirm'), back: buttonLabel('pause') });
    root.add([warn, owned, this.add.text(cx, 420, hint, uiText(12, '#8a8270')).setOrigin(0.5)]);
    this.pauseMenu = { root, items, sel: 0, armed: null, warn };
    this.drawPauseMenu();
  }

  private drawPauseMenu(): void {
    const m = this.pauseMenu;
    if (!m) return;
    const x = LOGICAL_WIDTH / 2 - 160;
    m.items.forEach((it, i) => {
      const on = i === m.sel;
      const armed = m.armed === i;
      it.box
        .clear()
        .fillStyle(armed ? 0x4a1410 : on ? 0x3a2a10 : 0x14100a, 0.95)
        .fillRect(x, it.y - 19, 320, 38)
        .lineStyle(2, armed ? 0xff6a50 : on ? 0xffd34d : 0x5a4a30, 1)
        .strokeRect(x, it.y - 19, 320, 38);
      it.label.setColor(on ? '#ffffff' : '#c8bca0').setText(on ? `▶ ${it.text}` : it.text);
    });
    m.warn.setVisible(m.armed !== null);
  }

  private activatePause(i: number): void {
    const m = this.pauseMenu;
    const it = m?.items[i];
    if (!m || !it) return;
    m.sel = i;
    if (it.confirm && m.armed !== i) {
      m.armed = i;
      this.drawPauseMenu();
      return;
    }
    it.run();
  }

  private updatePauseMenu(): void {
    const m = this.pauseMenu;
    if (!m) return;
    const c = this.controls;
    const n = m.items.length;
    const step = c.justDown('uiDown') ? 1 : c.justDown('uiUp') ? n - 1 : 0;
    if (step) {
      m.sel = (m.sel + step) % n;
      m.armed = null;
      this.drawPauseMenu();
    }
    if (c.justDown('uiConfirm')) this.activatePause(m.sel);
    // 패드 B = 계속(키보드 Esc는 전투 쪽 pause가 처리)
    else if (lastDevice() !== 'keyboard' && c.justDown('uiBack')) this.battle.resumeFromPause();
  }

  private closePauseMenu(): void {
    this.pauseMenu?.root.destroy();
    this.pauseMenu = null;
  }

  /** 결과: 이 캐릭터 숙련(성장 지도) 경험치와 진급 */
  /** 이번 판에 완수한 사연(없으면 빈 줄 없이) */
  private questLines(): string[] {
    const ids = this.battle.result?.quests ?? [];
    return ids.length > 0 ? [t('hud.result.quests', { names: ids.map((id) => QUESTS.quests[id]?.name ?? '').join(' · '), n: ids.length * QUESTS.points })] : [];
  }

  private masteryLine(): string {
    const m = this.battle.result?.mastery;
    if (!m) return '';
    const name = (charactersData.characters as Record<string, { name: string }>)[this.battle.payload.char]?.name ?? '';
    return m.to > m.from ? t('hud.result.masteryUp', { name, gain: m.gain, from: m.from, to: m.to, points: m.points }) : t('hud.result.mastery', { name, gain: m.gain, level: m.to });
  }

  /** 일시정지 화면: 지금까지 고른 업그레이드 */
  private ownedSummary(): string {
    const owned = this.battle.progression.owned;
    const names = Object.entries(owned)
      .filter(([, lv]) => lv > 0)
      .map(([id, lv]) => {
        const def = upgradesData.upgrades.find((u) => u.id === id);
        return def ? (def.maxLevel > 1 ? `${def.name} ${lv}` : def.name) : id;
      });
    return names.length > 0 ? t('hud.upgrades', { list: names.join(' · ') }) : '';
  }

  private showLevelUp(choices: Choice[]): void {
    this.hideLevelUp();
    const p = this.battle.progression;
    const root = this.add.container(0, 0);
    root.add(this.add.rectangle(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT, 0x000000, 0.55).setOrigin(0));
    root.add(this.add.text(LOGICAL_WIDTH / 2, 120, t('hud.levelUp.title', { n: p.level - p.pending + 1 }), textStyle(22, '#ffe14d')).setOrigin(0.5));
    const total = choices.length * CARD_W + (choices.length - 1) * CARD_GAP;
    const x0 = (LOGICAL_WIDTH - total) / 2;
    const y0 = 190;
    this.levelCursor = 0;
    this.levelCardX = choices.map((_, i) => x0 + i * (CARD_W + CARD_GAP));
    choices.forEach((c, i) => {
      const x = x0 + i * (CARD_W + CARD_GAP);
      const card = this.add.container(x, y0);
      const color = parseColor(RARITY.colors[c.rarity as keyof typeof RARITY.colors]);
      const bg = this.add.rectangle(0, 0, CARD_W, CARD_H, 0x1a1610, 0.94).setOrigin(0).setStrokeStyle(2, color);
      const icon = this.add.image(40, 44, manifest.image('ui', c.def.icon, 32, 32).key).setScale(2);
      const name = this.add.text(76, 22, c.def.name, textStyle(16));
      const rarity = this.add.text(76, 44, c.fallback ? t('hud.levelUp.supply') : RARITY.names[c.rarity as keyof typeof RARITY.names], textStyle(12, RARITY.colors[c.rarity as keyof typeof RARITY.colors]));
      const desc = this.add.text(12, 84, describeUpgrade(c.def, c.mods), { ...textStyle(12, '#e8dcc0'), wordWrap: { width: CARD_W - 24 } });
      const key = this.add.text(8, 6, String(i + 1), textStyle(12, '#ffe14d')).setName('key');
      card.add([bg, icon, name, rarity, desc, key]);
      bg.setInteractive({ useHandCursor: true }).on('pointerdown', () => this.pick(i));
      root.add(card);
    });
    const rr = this.add
      .text(LOGICAL_WIDTH / 2, y0 + CARD_H + 30, '', textStyle(13, p.rerolls > 0 ? '#ffffff' : '#807868'))
      .setOrigin(0.5)
      .setName('reroll');
    rr.setText(p.rerolls > 0 ? t('hud.levelUp.reroll', { key: buttonLabel('levelReroll'), n: p.rerolls }) : t('hud.levelUp.noReroll'));
    if (p.rerolls > 0) rr.setInteractive({ useHandCursor: true }).on('pointerdown', () => this.reroll());
    root.add(rr);
    root.add(this.add.text(LOGICAL_WIDTH / 2, y0 + CARD_H + 56, `${p.pending > 1 ? t('hud.levelUp.pending', { n: p.pending }) : ''}${lastDevice() === 'pad' ? t('hud.levelUp.helpPad', { pick: buttonLabel('levelConfirm') }) : lastDevice() === 'touch' ? t('hud.levelUp.helpTouch') : t('hud.levelUp.help')}`, textStyle(11, '#b0a890')).setOrigin(0.5));
    this.levelCursorGfx = this.add.graphics();
    root.add(this.levelCursorGfx);
    this.levelUp = root;
    this.levelUpOpenedAt = this.time.now;
    root.setAlpha(0.4);
  }

  /** 열린 직후 입력 잠금(PRD §3: 카드 숫자키 오입력 방지). 잠금 동안 반투명 */
  private get locked(): boolean {
    return this.time.now - this.levelUpOpenedAt < levels.inputLockMs;
  }

  private updateLevelUp(time: number): void {
    const root = this.levelUp;
    if (!root) return;
    const k = Math.min(1, (time - this.levelUpOpenedAt) / levels.inputLockMs);
    root.setAlpha(0.4 + 0.6 * k);
    if (this.locked) return;
    PICK_KEYS.forEach((a, i) => {
      if (this.controls.justDown(a)) this.pick(i);
    });
    if (this.controls.justDown('levelReroll')) this.reroll();
    const n = Math.max(1, this.levelCardX.length);
    if (this.controls.justDown('levelPrev')) this.levelCursor = (this.levelCursor + n - 1) % n;
    if (this.controls.justDown('levelNext')) this.levelCursor = (this.levelCursor + 1) % n;
    if (this.controls.justDown('levelConfirm')) this.pick(this.levelCursor);
    // 패드로 놀 때만 커서 테두리(키보드·마우스는 숫자·클릭)
    const g = this.levelCursorGfx?.clear();
    const x = this.levelCardX[this.levelCursor];
    if (g && x !== undefined && lastDevice() !== 'keyboard') g.lineStyle(3, 0xffffff, 1).strokeRect(x - 5, 185, CARD_W + 10, CARD_H + 10);
  }

  private pick(i: number): void {
    if (this.locked || !this.levelUp) return;
    this.battle.pickUpgrade(i);
  }

  private reroll(): void {
    if (this.locked || !this.levelUp) return;
    this.battle.rerollUpgrade();
  }

  private hideLevelUp(): void {
    this.levelUp?.destroy();
    this.levelUp = null;
  }

  /** 전투 시작 배너: 몇 번째 지역인지와 이번 판 목표(짧은 시간 안에 목적 전달) */
  /** 전투 시작 자막(ui/stageIntro): 그동안 전투 시계를 멈추고, 확인·클릭으로 건너뜀. 자동 진행(QA)에서는 생략 */
  private stageIntro: StageIntro | null = null;
  private showStageIntro(): void {
    const b = this.battle;
    const st = b.stage as typeof b.stage & { history?: { date: string; place: string; lines: string[] } };
    const order = mapData.nodes.map((n) => n.id);
    const n = order.indexOf(b.payload.stage) + 1 || 1;
    const tr = st.boss.trigger;
    const h = st.history;
    if (params.auto || !h) {
      const intro = this.add
        .text(LOGICAL_WIDTH / 2, LOGICAL_HEIGHT * 0.3, t('hud.intro', { n, total: order.length, region: st.region, name: st.name, lv: tr.level, time: mmss(tr.time) }), {
          ...textStyle(18, '#ffe14d'),
          align: 'center',
          stroke: '#1a1410',
          strokeThickness: 4,
          lineSpacing: 6,
        })
        .setOrigin(0.5);
      this.tweens.add({ targets: intro, alpha: 0, delay: guideData.stageIntroMs - 600, duration: 600, onComplete: () => intro.destroy() });
      this.showDoctrine();
      return;
    }
    b.clock.pause('intro');
    this.stageIntro = new StageIntro(
      this,
      {
        label: t('hud.introLabel', { n, total: order.length, region: st.region }),
        date: h.date,
        title: st.name,
        place: h.place,
        lines: h.lines,
        goal: t('hud.introGoal', { lv: tr.level, time: mmss(tr.time) }),
      },
      () => {
        b.clock.resume('intro');
        this.stageIntro = null;
        this.showDoctrine();
      },
      (cue) => b.audio.play(cue),
    );
    this.input.once('pointerdown', () => this.stageIntro?.skip());
  }

  /** 이번 판 작전 방침을 오른쪽 알림으로(정석 운용은 생략) */
  private showDoctrine(): void {
    const d = this.battle.doctrine;
    if (!d || d.mods.length + (d.tp ?? 0) + (d.seals ?? 0) === 0) return;
    this.items?.show(t('hud.doctrine', { name: d.name }), d.desc, '#7fd8ff');
  }

  /** 사연 퀘스트: 목표 판을 그리고, 대사 상자와 안내 문구를 그만큼 비켜 놓음 */
  private drawQuest(time: number): void {
    const b = this.battle;
    const hud = this.questHud;
    if (!hud) return;
    const v = b.result || b.run.defeated ? null : b.quests.view(b.clock.timeMs);
    const cam = b.cameras.main;
    hud.update(v, time, { x: cam.scrollX, y: cam.scrollY });
    if (this.dialogue) this.dialogue.top = hud.bottom > 0 ? hud.bottom + 6 : 0;
    const Q = hudData.quest;
    const g = this.guideText;
    if (v) g.setPosition(Q.tipX, Q.tipY);
    else g.setPosition(LOGICAL_WIDTH / 2, this.dialogue?.busy ? 158 : 120);
    // 줄 너비는 바뀔 때만(매번 글자를 다시 그리지 않게)
    const wrap = v ? Q.tipW : 0;
    if (wrap !== this.tipWrap) g.setWordWrapWidth((this.tipWrap = wrap));
  }

  private drawObjective(): void {
    const b = this.battle;
    const d = b.director;
    const boss = b.stage.boss;
    // 보스 예고 뒤에는 경고·보스 이름표·체력 막대가 목표를 보여 줌(위쪽 가운데가 겹치지 않게 숨김)
    this.objText.setVisible(!b.result && d.bossAt === null);
    if (this.objText.visible) this.objText.setText(t('hud.obj.survive', { lv: boss.trigger.level, time: mmss(boss.trigger.time) }));
  }
}

interface PauseMenu {
  root: Phaser.GameObjects.Container;
  items: { box: Phaser.GameObjects.Graphics; label: Phaser.GameObjects.Text; y: number; text: string; run: () => void; confirm: boolean }[];
  sel: number;
  /** 철수 확인 대기 중인 칸(한 번 더 누르면 확정) */
  armed: number | null;
  warn: Phaser.GameObjects.Text;
}
