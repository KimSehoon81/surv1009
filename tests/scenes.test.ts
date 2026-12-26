import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

// C키(질주) 오류(2026-12-26)를 되풀이하지 않게:
//  1) 장면은 다시 시작해도 같은 객체라, 필드를 create()에서 되돌리지 않으면 지난 판 값이 남는다
//     (전투 시계는 0부터 다시 가는데 '질주를 다시 쓸 수 있는 시각'이 남아 두 번째 판에서 C가 안 먹었음)
//  2) justDown은 누름을 한 번만 돌려주고 지운다. 한 함수에서 같은 키를 두 번 읽으면 두 번째는 늘 false

const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : p.endsWith('.ts') ? [p] : [];
  });
const parse = (file: string, text = readFileSync(file, 'utf8')) => ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);

/** 새 판에서 되돌리지 않아도 되는 필드와 그 이유 */
const KEEP: Record<string, string> = {
  'BattleScene.perf': '성능 측정(create에서 누적만 비움)',
  'BattleScene.killDir': '쓰기 직전에 늘 새로 넣음',
  'BattleScene.rushSeq': '일련번호(겹치지 않기만 하면 됨)',
  'BattleScene.modalClosedFrame': '게임 전체 프레임 번호(판과 상관없이 계속 늘어남)',
  'BattleScene.airStrike': '켠 함수 안에서 바로 끔',
  'BattleScene.debugNpcIndex': '디버그 키',
  'BattleScene.debugComboIndex': '디버그 키',
  'BattleScene.debugSetIndex': '디버그 키',
  'BattleScene.debugCardIndex': '디버그 키',
  'BattleScene.invincible': '디버그 키(무적)',
  'PrepScene.archIdx': '추천 덱을 지난번에 이어서 넘겨 봄(의도)',
  'SettingsScene.captureEndedAt': '게임 전체 프레임 번호',
};

const isFn = (n: ts.Node): boolean => ts.isArrowFunction(n) || ts.isFunctionExpression(n);
/** this.이름 이면 그 이름 */
const own = (n: ts.Node): string | null => (ts.isPropertyAccessExpression(n) && n.expression.kind === ts.SyntaxKind.ThisKeyword ? n.name.text : null);

/** 장면 클래스마다: 처음 값이 있는데 시작할 때(create·init·preload와 거기서 부르는 함수) 되돌리지 않는 필드 */
function staleFields(file: string, text?: string): string[] {
  const out: string[] = [];
  const visit = (cls: ts.Node): void => {
    if (!ts.isClassDeclaration(cls) || !cls.heritageClauses?.some((h) => /Scene$/.test(h.types[0]?.expression.getText() ?? ''))) return ts.forEachChild(cls, visit);
    const fields = cls.members.filter((m): m is ts.PropertyDeclaration => ts.isPropertyDeclaration(m) && m.initializer !== undefined && !isFn(m.initializer)).filter((m) => {
      // readonly는 속이 바뀌는 것(배열·객체·new)만
      const fixed = m.modifiers?.some((x) => x.kind === ts.SyntaxKind.ReadonlyKeyword || x.kind === ts.SyntaxKind.StaticKeyword);
      const init = m.initializer as ts.Expression;
      return !fixed || ts.isArrayLiteralExpression(init) || ts.isObjectLiteralExpression(init) || ts.isNewExpression(init);
    });
    const methods = new Map(cls.members.filter(ts.isMethodDeclaration).map((m) => [m.name.getText(), m] as const));
    const reset = new Set<string>();
    const seen = new Set<string>();
    const run = (name: string): void => {
      const body = methods.get(name)?.body;
      if (!body || seen.has(name)) return;
      seen.add(name);
      const walk = (n: ts.Node): void => {
        // 나중에 불리는 함수 속의 대입은 되돌리기가 아님(닫힐 때 SHUTDOWN 정리는 인정)
        if (isFn(n) && !(ts.isCallExpression(n.parent) && /SHUTDOWN/.test(n.parent.arguments[0]?.getText() ?? ''))) return;
        if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
          const l = n.left;
          const f = own(l) ?? (ts.isPropertyAccessExpression(l) && l.name.text === 'length' ? own(l.expression) : null);
          if (f) reset.add(f);
        }
        if (ts.isCallExpression(n)) {
          const c = n.expression;
          const called = own(c);
          if (called) run(called);
          else if (ts.isPropertyAccessExpression(c) && /^(clear|reset)$/.test(c.name.text) && own(c.expression)) reset.add(own(c.expression) as string);
          else if (c.getText() === 'Object.assign' && n.arguments[0] && own(n.arguments[0])) reset.add(own(n.arguments[0]) as string);
        }
        ts.forEachChild(n, walk);
      };
      walk(body);
    };
    ['init', 'preload', 'create'].forEach(run);
    for (const f of fields) {
      const name = f.name.getText();
      if (!reset.has(name)) out.push(`${cls.name?.text}.${name}`);
    }
  };
  visit(parse(file, text));
  return out;
}

/** 한 함수 안에서 같은 이름의 누름을 두 번 읽는 곳 */
function doubleReads(file: string, text?: string): string[] {
  const out: string[] = [];
  const sf = parse(file, text);
  const visit = (n: ts.Node): void => {
    if ((ts.isMethodDeclaration(n) || ts.isFunctionDeclaration(n)) && n.body) {
      const seen = new Map<string, number>();
      const walk = (k: ts.Node): void => {
        if (ts.isCallExpression(k) && ts.isPropertyAccessExpression(k.expression) && k.expression.name.text === 'justDown') {
          const a = k.arguments[0];
          if (a && ts.isStringLiteral(a)) seen.set(a.text, (seen.get(a.text) ?? 0) + 1);
        }
        ts.forEachChild(k, walk);
      };
      walk(n.body);
      for (const [a, c] of seen) if (c > 1) out.push(`${file} ${n.name?.getText()}(): '${a}' ${c}번`);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

describe('장면: 지난 판이 다음 판에 남지 않게', () => {
  it('처음 값이 있는 필드는 새 판(create)에서 모두 되돌린다', () => {
    const stale = files('src/scenes').flatMap((f) => staleFields(f));
    // 여기 걸리면: create()에서 처음 값으로 되돌리거나, 남아도 되는 이유를 KEEP에 적기
    expect(stale.filter((f) => !(f in KEEP))).toEqual([]);
    expect(Object.keys(KEEP).filter((f) => !stale.includes(f))).toEqual([]);
  });

  it('같은 누름을 한 함수에서 두 번 읽지 않는다', () => {
    // 여기 걸리면: const pressed = controls.justDown('…')로 한 번만 읽고 나눠 쓰기
    expect(files('src').flatMap((f) => doubleReads(f))).toEqual([]);
  });

  it('검사가 실제 오류를 잡는다(C키 오류를 그대로 되살린 코드)', () => {
    const scene = (create: string) => `class A extends Phaser.Scene { sprint = createSprint(); private list: number[] = []; readonly bag = new Map(); readonly N = 3; onHit = () => 1;
      create() { ${create} } tick() { if (this.c.justDown('sprint') && lock) deny(); else if (this.c.justDown('sprint')) dash(); } }`;
    expect(staleFields('a.ts', scene(''))).toEqual(['A.sprint', 'A.list', 'A.bag']);
    expect(staleFields('a.ts', scene('this.on(() => { this.sprint = x; }); this.list = [];'))).toEqual(['A.sprint', 'A.bag']);
    expect(staleFields('a.ts', scene('this.sprint = createSprint(); this.list.length = 0; this.bag.clear();'))).toEqual([]);
    expect(doubleReads('a.ts', scene(''))).toEqual(["a.ts tick(): 'sprint' 2번"]);
  });
});
