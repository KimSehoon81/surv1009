import * as Phaser from 'phaser';
import doctrineData from '../data/doctrines.json';
import { availableDoctrines, pickDoctrine, type DoctrineDef } from '../core/doctrine';

const DOCTRINES = doctrineData.list as DoctrineDef[];
import stagesData from '../data/stages.json';
import cardsData from '../data/cards.json';
import combosData from '../data/combos.json';
import archData from '../data/deckArchetypes.json';
import characters from '../data/characters.json';
import skillsData from '../data/skills.json';
import mapData from '../data/map.json';
import metaData from '../data/meta.json';
import { autoEquip, buyStartUpgrade, nextCost, openSlots, type StartUpgradeDef } from '../core/meta';
import { LOGICAL_HEIGHT, LOGICAL_WIDTH } from '../config/display';
import { addCard, archetypeDeck, available, comboCoverage, countBy, maxCopies, removeCard, validateDeck, type DeckCard, type DeckError, type DeckRules } from '../core/deckBuild';
import type { Loadout } from '../core/save';
import { manifest } from '../assets/manifest';
import { isCharacterId, isImplemented, type CharacterId } from '../entities/Player';
import { InputMap } from '../systems/input';
import { loadProfile, updateProfile } from '../systems/save';
import { uiText } from '../ui/text';
import { FocusGroup, UI, UiButton, UiList, panel } from '../ui/widgets';
import type { BattlePayload, MapPayload, PrepPayload } from '../types/scenes';
import { SceneKey } from './keys';
import { t } from '../i18n';
import { hintVars } from '../ui/buttons';
import { params } from '../config/params';
import { playMenuMusic } from '../systems/frontAudio';
import webJson from '../data/skillWeb.json';
import { buildWeb, masteryLevel, points, type WebData } from '../core/web';
import type { WebPayload } from '../types/scenes';

const WEB = webJson as unknown as WebData;

const CARDS = cardsData.cards as Record<string, DeckCard>;
const RULES = cardsData.deckRules as DeckRules;
const TAG_NAMES = cardsData.tags as Record<string, string>;
/** 덱 줄 설명: 등급·효과 + 이 카드 병과가 들어가는 조합 이름 */
function cardHint(id: string): string {
  const c = (cardsData.cards as Record<string, { tag?: string; grade?: string; desc?: string }>)[id];
  if (!c) return '';
  const combos = (combosData.combos as { name: string; tags: string[] }[]).filter((k) => c.tag && k.tags.includes(c.tag)).map((k) => k.name);
  const head = [c.grade ? t(`card.grade.${c.grade}`) : '', c.desc ?? ''].filter(Boolean).join(' · ');
  return combos.length > 0 ? `${head}\n${t('prep.deckCombos', { list: combos.slice(0, 5).join(', ') })}` : head;
}
const SKILLS = skillsData.skills as Record<string, { name: string; slot: string; tpCost: number; unlock: string; desc?: string; timeline?: string }>;
const deckErr = (e: DeckError): string => t(`prep.deckErr.${e}`, { n: RULES.size });

/**
 * 출정 준비(PRD §3): 좌 캐릭터 · 중 덱 20장 · 우 고급 스킬 슬롯·스타팅 포인트·지역 정보.
 * 키보드(←→ 칸 이동, ↑↓ 고르기, Enter, +/−, Esc)와 마우스 둘 다. 고른 구성은 저장되고 전투에 그대로 넘어간다.
 */
export class PrepScene extends Phaser.Scene {
  private controls!: InputMap;
  private payload!: PrepPayload;
  private loadout!: Loadout;
  private unlockedCards: string[] = [];
  private charList!: UiList;
  private deckList!: UiList;
  private deckHint?: Phaser.GameObjects.Text;
  private skillList!: UiList;
  private doctrineList!: UiList;
  private doctrineHint!: Phaser.GameObjects.Text;
  /** 추천 덱 종류(누를 때마다 다음) */
  private archIdx = -1;
  private shopList!: UiList;
  private meritText!: Phaser.GameObjects.Text;
  private deckTitle!: Phaser.GameObjects.Text;
  private charInfo!: Phaser.GameObjects.Text;
  private charImg!: Phaser.GameObjects.Image;
  private message!: Phaser.GameObjects.Text;
  private focus!: FocusGroup;
  private webBtn!: UiButton;

  constructor() {
    super(SceneKey.Prep);
  }

  init(data: PrepPayload): void {
    this.payload = data;
  }

  create(): void {
    this.controls = new InputMap(this);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => this.controls.destroy());
    const prof = loadProfile();
    playMenuMusic(this);
    this.unlockedCards = prof.unlocks.cards ?? [];
    // 첫 판·저장 없음: 기본 덱 자동 적용
    const saved = prof.loadout;
    this.loadout = {
      char: saved && prof.unlocks.chars.includes(saved.char) ? saved.char : (prof.unlocks.chars[0] ?? 'A01'),
      deck: saved && validateDeck(saved.deck, CARDS, RULES, this.unlockedCards).length === 0 ? [...saved.deck] : [...cardsData.starterDeck],
      doctrine: saved?.doctrine ?? doctrineData.default,
      skills: autoEquip({ ...Object.fromEntries(skillsData.slots.map((s) => [s.key, s.equip])), ...(saved?.skills ?? {}) }, openSlots(prof), prof.unlocks.skills, (id) => SKILLS[id]?.slot),
    };

    const st = (stagesData.stages as Record<string, { name: string; region: string }>)[this.payload.stage];
    this.add.rectangle(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT, 0x14100c).setOrigin(0);
    this.add.text(12, 10, t('prep.title', { region: st?.region ?? '', name: st?.name ?? this.payload.stage }), uiText(18, UI.hi));

    // 좌: 캐릭터
    panel(this, 12, 40, 220, 400, t('prep.chars'));
    this.charList = new UiList(this, 16, 64, 212, 6);
    // 발 기준점으로 놓는다(프레임이 100px든 큰 200px(_L)든 같은 자리)
    this.charImg = this.add.image(122, 350, manifest.sheetKey(this.loadout.char as CharacterId, 'move_slow'), 0).setOrigin(manifest.anchor.x, manifest.anchor.y).setScale(1.2);
    this.charInfo = this.add.text(20, 360, '', { ...uiText(12), lineSpacing: 4 });

    // 중: 덱
    panel(this, 244, 40, 340, 400);
    this.deckTitle = this.add.text(252, 46, '', uiText(13, UI.hi));
    this.deckList = new UiList(this, 248, 68, 332, 18, 18, (it) => this.deckHint?.setText(it?.hint ?? ''));
    // 고른 카드의 등급·효과·들어가는 조합(덱 목록 아래)
    this.deckHint = this.add.text(252, 396, '', { ...uiText(11, '#e8dcc0'), wordWrap: { width: 324 }, lineSpacing: 2 });

    // 우: 스킬 슬롯·스타팅 포인트·지역 정보
    panel(this, 596, 40, 352, 400, t('prep.skillSlots'));
    const skillHint = (it: { hint?: string } | undefined) => hint.setText(it?.hint ?? '');
    this.skillList = new UiList(this, 600, 64, 344, 4, 18, skillHint);
    this.add.text(604, 146, t('prep.starting', hintVars()), uiText(13, UI.hi));
    this.meritText = this.add.text(940, 146, '', uiText(12, UI.hi)).setOrigin(1, 0);
    const hint = this.add.text(604, 270, '', { ...uiText(11, UI.dim), wordWrap: { width: 336 } });
    this.shopList = new UiList(this, 600, 166, 344, 6, 17, (it) => hint.setText(it?.hint ?? ''));
    // 전공은 되돌릴 수 없으니 마우스·터치는 처음 누르면 설명, 한 번 더 누르면 구매
    this.shopList.confirmClick = true;
    const node = mapData.nodes.find((n) => n.id === this.payload.stage);
    // 작전 방침(doctrines.json): 판마다 하나, 얻는 것과 잃는 것
    this.add.text(604, 290, t('prep.doctrine'), uiText(13, UI.hi));
    this.doctrineHint = this.add.text(604, 380, '', { ...uiText(11, '#e8dcc0'), wordWrap: { width: 336 }, lineSpacing: 2 });
    this.doctrineList = new UiList(this, 600, 308, 344, 4, 17, (it) => this.doctrineHint.setText(it?.hint ?? ''));
    // 지역 대응 요령 한 줄(적·보스·방해는 작전지도에)
    this.add.text(604, 404, node ? t('prep.counter', { counter: node.counter }) : '', { ...uiText(11, UI.dim), wordWrap: { width: 336 } });

    // 아래: 덱 버튼 + 출정
    const by = 470;
    const btnRec = new UiButton(this, 296, by, t('prep.recDeck'), () => this.nextArchetype());
    const btnDef = new UiButton(this, 384, by, t('prep.baseDeck'), () => this.setDeck([...cardsData.starterDeck], t('prep.baseDeck')));
    const btnSave = new UiButton(this, 486, by, t('prep.presetSave'), () => this.savePreset());
    const btnLoad = new UiButton(this, 626, by, t('prep.presetLoad'), () => this.loadPreset());
    const btnGo = new UiButton(this, 840, by, t('prep.go'), () => this.sortie());
    this.webBtn = new UiButton(this, 122, by, t('prep.web'), () => this.openWeb());
    this.add.text(12, LOGICAL_HEIGHT - 22, t('prep.help', hintVars()), uiText(11, UI.dim));
    this.message = this.add.text(LOGICAL_WIDTH / 2, by + 34, '', uiText(12, UI.hi)).setOrigin(0.5);

    this.focus = new FocusGroup([this.charList, this.webBtn, this.deckList, this.skillList, this.shopList, this.doctrineList, btnRec, btnDef, btnSave, btnLoad, btnGo]);
    // 첫 포커스는 출정: 기본 구성 그대로 Enter 한 번이면 출정
    this.focus.focus(10);
    this.refresh();
    if (params.auto) this.time.delayedCall(300, () => this.sortie());
  }

  private say(msg: string, color: string = UI.hi): void {
    this.message.setText(msg).setColor(color);
  }

  private setDeck(deck: string[], msg?: string): void {
    this.loadout.deck = deck;
    if (msg) this.say(msg);
    this.refresh();
  }

  /** 추천 덱: 누를 때마다 다음 종류(data/deckArchetypes.json) — 이름·설명·만들 수 있는 조합 수 */
  private nextArchetype(): void {
    const list = archData.list;
    this.archIdx = (this.archIdx + 1) % list.length;
    const a = list[this.archIdx];
    if (!a) return;
    const deck = archetypeDeck(CARDS, combosData.combos, RULES, this.unlockedCards, a);
    const n = comboCoverage(deck, CARDS, combosData.combos);
    this.setDeck(deck, t('prep.recDeckArch', { i: this.archIdx + 1, total: list.length, name: a.name, desc: a.desc, n }));
  }

  private savePreset(): void {
    const deck = [...this.loadout.deck];
    updateProfile((d) => {
      d.deckPreset = deck;
    });
    this.say(t('prep.presetSaved'));
  }

  private loadPreset(): void {
    const p = loadProfile().deckPreset;
    if (!p) this.say(t('prep.noPreset'), UI.bad);
    else this.setDeck([...p], t('prep.presetLoaded'));
  }

  private refresh(): void {
    const prof = loadProfile();
    const l = this.loadout;
    // 캐릭터
    this.charList.setItems(
      // 해금됐고 구현된 캐릭터만(미구현 골격은 숨김)
      prof.unlocks.chars.filter(isImplemented).map((id) => {
        const c = characters.characters[id];
        return {
          label: `${id === l.char ? '● ' : '  '}${c.name}`,
          color: id === l.char ? UI.hi : UI.text,
          onSelect: () => {
            l.char = id;
            this.refresh();
          },
        };
      }),
    );
    if (isCharacterId(l.char)) {
      const c = characters.characters[l.char];
      this.charImg.setTexture(manifest.sheetKey(l.char, 'move_slow'), 0);
      // 숙련(성장 지도): 레벨과 남은 포인트, 남았으면 버튼에 점
      const cw = prof.web?.[l.char];
      // (points는 규칙 판이 바뀐 저장의 칸을 환급한 것으로 셈)
      const free = points(buildWeb(WEB, l.char), cw, WEB.mastery).free;
      const level = masteryLevel(cw?.xp ?? 0, WEB.mastery).level;
      this.charInfo.setText(`${t('prep.charInfo', { name: c.name, role: c.role, hp: c.stats.hp, atk: c.stats.attack, spd: c.stats.moveSpeed })}\n${t('prep.mastery', { level, free })}`);
      this.webBtn.setLabel(free > 0 ? t('prep.webPoints', { n: free }) : t('prep.web'));
    }
    // 덱
    const counts = countBy(l.deck);
    const avail = available(CARDS, RULES, this.unlockedCards);
    const errs = validateDeck(l.deck, CARDS, RULES, this.unlockedCards);
    this.deckTitle.setText(`${t('prep.deck', { n: l.deck.length, size: RULES.size })}${errs.length > 0 ? `  ⚠ ${errs.map(deckErr).join(', ')}` : ''}`).setColor(errs.length > 0 ? UI.bad : UI.hi);
    this.deckList.setItems(
      avail.map((id) => {
        const c = CARDS[id];
        const n = counts.get(id) ?? 0;
        return {
          label: `${c?.name ?? id} · ${TAG_NAMES[c?.tag ?? ''] ?? ''}`,
          right: `${n}/${maxCopies(c, RULES)}`,
          color: n > 0 ? UI.text : UI.dim,
          hint: cardHint(id),
          onSelect: () => this.setDeck(addCard(l.deck, id, CARDS, RULES, this.unlockedCards)),
          onAdjust: (d: number) => this.setDeck(d > 0 ? addCard(l.deck, id, CARDS, RULES, this.unlockedCards) : removeCard(l.deck, id)),
        };
      }),
    );
    // 스타팅 포인트 상점(§8.2)
    const defs = metaData.startUpgrades as Record<string, StartUpgradeDef>;
    this.meritText.setText(t('hud.merit', { n: prof.merit }));
    this.shopList.setItems(
      Object.entries(defs).map(([id, d]) => {
        const lv = prof.startUpgrades[id] ?? 0;
        const cost = nextCost(prof, id, defs);
        return {
          label: `${d.name} ${lv}/${d.maxLevel}`,
          right: cost === null ? t('prep.max') : `${cost}`,
          color: cost !== null && prof.merit >= cost ? UI.text : UI.dim,
          hint: d.effect,
          onSelect: () => {
            const r = buyStartUpgrade(loadProfile(), id, defs);
            if (r.ok) {
              updateProfile(() => r.save);
              this.say(t('prep.upgraded', { name: d.name, effect: d.effect }), UI.good);
            } else this.say(t(r.error === 'merit' ? 'prep.err.merit' : r.error === 'max' ? 'prep.err.max' : 'prep.err.unknown'), UI.bad);
            this.refresh();
          },
        };
      }),
    );
    // 작전 방침: 열린 것은 Enter로 고름, 잠긴 것은 여는 지역 표시
    const captured = (id: string) => prof.stages[id]?.captured === true;
    const cur = this.currentDoctrine();
    this.doctrineList.setItems(
      DOCTRINES.map((d) => {
        const open = availableDoctrines(DOCTRINES, captured).includes(d);
        const where = d.unlock ? ((stagesData.stages as Record<string, { name: string }>)[d.unlock]?.name ?? d.unlock) : '';
        return {
          label: `${d.id === cur?.id ? '▶ ' : '   '}${d.name}`,
          right: open ? (d.id === cur?.id ? t('prep.doctrineOn') : '') : t('prep.doctrineLocked', { name: where }),
          color: !open ? UI.dim : d.id === cur?.id ? UI.hi : UI.text,
          disabled: !open,
          hint: d.desc,
          onSelect: () => {
            l.doctrine = d.id;
            this.say(t('prep.doctrinePicked', { name: d.name, desc: d.desc }), UI.good);
            this.refresh();
          },
        };
      }),
    );
    if (!this.doctrineHint.text && cur) this.doctrineHint.setText(cur.desc);
    // 스킬 슬롯: 열린 슬롯만 장착(세이브 해금), Enter로 해금된 스킬 중 돌려 고르기
    const open = openSlots(prof);
    this.skillList.setItems(
      skillsData.slots.map((slot) => {
        const choices = prof.unlocks.skills.filter((id) => SKILLS[id]?.slot === slot.key);
        const cur = l.skills[slot.key];
        const def = cur ? SKILLS[cur] : undefined;
        if (!open.includes(slot.key)) {
          const next = Object.values(SKILLS).find((s) => s.slot === slot.key);
          return { label: `${slot.key}  ${t('prep.locked')}`, right: next ? `${next.unlock}` : '', disabled: true };
        }
        return {
          label: `${slot.key}  ${def?.name ?? t('prep.emptySlot')}`,
          right: def ? `${choices.length > 1 ? `${choices.indexOf(cur ?? '') + 1}/${choices.length}  ` : ''}${t('prep.skillCost', { n: def.tpCost })}` : '',
          hint: def ? `${def.desc ?? ''}${choices.length > 1 ? ` — ${t('prep.skillCycle')}` : ''}` : '',
          onSelect: () => {
            if (choices.length === 0) return;
            const i = cur ? choices.indexOf(cur) : -1;
            l.skills[slot.key] = choices[(i + 1) % choices.length] ?? null;
            this.refresh();
          },
        };
      }),
    );
  }

  private currentDoctrine(): DoctrineDef | undefined {
    const prof = loadProfile();
    return pickDoctrine(DOCTRINES, this.loadout.doctrine, (id) => prof.stages[id]?.captured === true, doctrineData.default);
  }

  /** 성장 지도: 지금 고른 캐릭터·구성을 저장하고 연다(닫으면 이 준비 화면으로) */
  private openWeb(): void {
    const l = this.loadout;
    updateProfile((d) => {
      d.loadout = { char: l.char, deck: [...l.deck], skills: { ...l.skills }, doctrine: l.doctrine };
    });
    const payload: WebPayload = { char: l.char, stage: this.payload.stage };
    this.scene.start(SceneKey.Web, payload);
  }

  private sortie(): void {
    const l = this.loadout;
    const errs = validateDeck(l.deck, CARDS, RULES, this.unlockedCards);
    if (errs.length > 0) {
      this.say(t('prep.cannotGo', { list: errs.map(deckErr).join(', ') }), UI.bad);
      return;
    }
    const loadout: Loadout = { char: l.char, deck: [...l.deck], skills: { ...l.skills }, doctrine: this.currentDoctrine()?.id };
    updateProfile((d) => {
      d.loadout = loadout;
    });
    const payload: BattlePayload = { stage: this.payload.stage, char: (isCharacterId(l.char) ? l.char : 'A01') as CharacterId, deck: loadout.deck, skills: loadout.skills, doctrine: loadout.doctrine };
    this.scene.start(SceneKey.Battle, payload);
  }

  override update(): void {
    const c = this.controls;
    if (c.justDown('uiBack')) {
      const payload: MapPayload = { focus: this.payload.stage };
      this.scene.start(SceneKey.Map, payload);
    } else this.focus.handle(c);
    c.endFrame();
  }
}
