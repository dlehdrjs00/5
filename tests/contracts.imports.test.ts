/**
 * 정적 계약: 게임 코드(src/)는 테스트 보조 모듈 src/sim/testSupport.ts 를 import 하지 않는다 (R1-03).
 *
 * testSupport 는 시나리오 구성을 위해 RunSimulation 의 내부 상태를 직접 바꾸는 테스트 전용 모듈이다.
 * 게임 번들의 의존 그래프에 들어가지 않도록 src/ 아래 모든 .ts 파일(testSupport.ts 자신 제외)을 검사한다.
 *
 * - 원문은 import.meta.glob(query '?raw')로 읽는다. vitest 에서 .ts 원문은 그대로 오지만(*.css 는 빈 문자열이 되는 함정이 있다)
 *   빈 목록·빈 원문으로 통과하지 않도록 따로 확인한다. src/ 의 코드 파일이 모두 .ts 인지도 함께 본다.
 * - TypeScript 파서로 코드만 본다(일반 주석은 검사하지 않고, 컴파일러 지시문인 /// <reference path> 는 같은 기준으로 본다).
 *   모듈 지정자는 모두 문자열 리터럴이므로 코드의 문자열·템플릿 리터럴에 'testSupport'(대소문자 무시)가 나오면 위반이다.
 *   그래서 형태(import · import type · export … from · 부수효과 import · import() · require() · typeof import() · new URL(…))와
 *   표기('./testSupport', '../sim/testSupport', '/src/sim/testSupport.ts?raw' 등)를 가리지 않는다.
 *   대소문자를 무시하는 것은 대소문자를 가리지 않는 파일 시스템(macOS·Windows)에서 '../sim/TestSupport' 도 같은 파일이기 때문이다.
 * - 대상을 정적으로 알 수 없는 동적 import(문자열 리터럴이 아닌 import()·require() 인자, import.meta.glob)는
 *   이 계약을 확인할 수 없으므로 위반으로 본다.
 * - 검사기가 위 형태를 모두 잡는지는 합성 소스로 먼저 확인하고, 실제 던전 씬 원문으로 예전 import 를 되살려 회귀도 재현한다.
 */
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/** src/ 아래 모든 .ts 원문 (키: 이 파일 기준 상대 경로 '../src/…') */
const SOURCES = import.meta.glob<string>('../src/**/*.ts', { query: '?raw', import: 'default', eager: true });
/** src/ 아래 .ts 가 아닌 코드 파일 (있으면 위 검사가 놓치므로 없어야 한다. 키만 쓴다) */
const NON_TS_CODE = import.meta.glob('../src/**/*.{tsx,mts,cts,js,jsx,mjs,cjs}');

/** 테스트 보조 모듈 (저장소 루트 기준 경로) — 검사 대상에서 빠지는 유일한 파일 */
const TEST_SUPPORT_FILE = 'src/sim/testSupport.ts';
/** 자동 조종을 쓰는 게임 코드 (회귀 재현에 쓴다) */
const DUNGEON_SCENE_FILE = 'src/scenes/DungeonScene.ts';
/** 코드 문자열에 이 이름이 나오면 위반 */
const TEST_SUPPORT_NAME = /testsupport/i;

interface Violation {
  file: string;
  line: number;
  reason: string;
}

/** glob 키('../src/…')를 저장소 루트 기준 경로('src/…')로 */
const repoPath = (globKey: string): string => globKey.replace(/^(?:\.\.\/)+/, '');

/** import.meta.glob 호출의 피호출식인가 */
function isImportMetaGlob(callee: ts.Expression): boolean {
  return (
    ts.isPropertyAccessExpression(callee) &&
    callee.name.text === 'glob' &&
    ts.isMetaProperty(callee.expression) &&
    callee.expression.keywordToken === ts.SyntaxKind.ImportKeyword &&
    callee.expression.name.text === 'meta'
  );
}

/** 소스에서 testSupport 를 가리키거나 대상을 확인할 수 없는 모듈 참조를 모두 찾는다 */
function findTestSupportUses(file: string, source: string): Violation[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const out: Violation[] = [];
  const add = (pos: number, reason: string): void => {
    out.push({ file, line: sf.getLineAndCharacterOfPosition(pos).line + 1, reason });
  };
  for (const ref of sf.referencedFiles) {
    if (TEST_SUPPORT_NAME.test(ref.fileName)) add(ref.pos, `/// <reference path="${ref.fileName}" />`);
  }
  const visit = (node: ts.Node): void => {
    if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) {
      if (TEST_SUPPORT_NAME.test(node.text)) add(node.getStart(sf), `문자열 '${node.text}'`);
    } else if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const first = node.arguments[0];
      const dynamicLoad = callee.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(callee) && callee.text === 'require');
      if (dynamicLoad && (first === undefined || !ts.isStringLiteralLike(first))) {
        add(node.getStart(sf), `대상을 정적으로 알 수 없는 ${callee.getText(sf)}()`);
      } else if (isImportMetaGlob(callee)) {
        add(node.getStart(sf), '대상을 정적으로 확인할 수 없는 import.meta.glob()');
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

describe('검사기 자체 확인 (합성 소스)', () => {
  /** 잡아야 하는 형태 (파일 위치는 src/scenes 로 가정) */
  const CAUGHT: readonly string[] = [
    "import { autopilotInput } from '../sim/testSupport';",
    "import type { TickedEvent } from '../sim/testSupport';",
    'import { type TickedEvent, makeInput } from "../sim/testSupport.ts";',
    "import * as support from '../../src/sim/testSupport.js';",
    "import '../sim/testSupport';",
    "export * from '../sim/testSupport';",
    "export { makeInput } from '/src/sim/testSupport';",
    "export async function load() { return import('../sim/testSupport'); }",
    'export async function load() { return import(`../sim/testSupport`); }',
    "export async function load() { return import('../sim/testSupport.ts?raw'); }",
    "export type Support = typeof import('../sim/TestSupport');",
    "import support = require('../sim/testSupport');",
    '/// <reference path="../sim/testSupport.ts" />',
    "export const url = new URL('../sim/testSupport.ts', import.meta.url);",
    // 대상을 정적으로 알 수 없는 동적 import
    "export async function load(name: string) { return import(name); }",
    'export async function load(name: string) { return import(`../sim/${name}`); }',
    "export function load(name: string): unknown { return require(name); }",
    "export const mods = import.meta.glob('../sim/*.ts', { eager: true });",
  ];
  /** 잡지 않아야 하는 형태 (주석·다른 모듈·식별자 이름) */
  const CLEAN: readonly string[] = [
    "import { autopilotInput } from '../sim/autopilot';",
    "// import { autopilotInput } from '../sim/testSupport';",
    "/* 예전에는 '../sim/testSupport' 를 썼다 */ import { RunSimulation } from '../sim/RunSimulation';",
    '/** 테스트 보조(testSupport)와 분리한 자동 조종 */ export const notFromTestSupport = 1;',
    "export async function load() { return import('../sim/autopilot'); }",
  ];

  it.each(CAUGHT)('잡는다: %s', (source) => {
    expect(findTestSupportUses('src/scenes/Example.ts', source).length).toBeGreaterThan(0);
  });

  it.each(CLEAN)('통과: %s', (source) => {
    expect(findTestSupportUses('src/scenes/Example.ts', source)).toEqual([]);
  });

  it('위반 위치는 1부터 센 줄 번호로 알려 준다', () => {
    const source = "import { RunSimulation } from '../sim/RunSimulation';\nimport { autopilotInput } from '../sim/testSupport';\n";
    expect(findTestSupportUses('src/scenes/Example.ts', source)).toEqual([
      { file: 'src/scenes/Example.ts', line: 2, reason: "문자열 '../sim/testSupport'" },
    ]);
  });
});

describe('게임 코드(src/)는 테스트 보조 모듈을 import 하지 않는다', () => {
  const files = Object.entries(SOURCES).map(([key, source]) => ({ file: repoPath(key), source }));
  const checked = files.filter((f) => f.file !== TEST_SUPPORT_FILE);

  it('검사 대상을 실제로 읽었다 (빈 목록·빈 원문으로 통과하지 않는다)', () => {
    const names = files.map((f) => f.file);
    expect(names).toContain(TEST_SUPPORT_FILE);
    expect(names).toContain(DUNGEON_SCENE_FILE);
    expect(checked.length).toBe(files.length - 1);
    expect(checked.length).toBeGreaterThan(0);
    for (const f of files) expect(f.source.length, f.file).toBeGreaterThan(0);
    expect(Object.keys(NON_TS_CODE).map(repoPath)).toEqual([]);
  });

  it('testSupport.ts 를 뺀 모든 .ts 파일에 testSupport 를 가리키는 참조나 확인할 수 없는 동적 import 가 없다', () => {
    expect(checked.flatMap((f) => findTestSupportUses(f.file, f.source))).toEqual([]);
  });

  it('회귀 재현: 실제 던전 씬 원문의 자동 조종 import 를 예전 경로(../sim/testSupport)로 되돌리면 잡힌다', () => {
    const source = files.find((f) => f.file === DUNGEON_SCENE_FILE)?.source ?? '';
    const reverted = source.replace("from '../sim/autopilot';", "from '../sim/testSupport';");
    // 던전 씬은 자동 조종을 src/sim/autopilot.ts 에서 직접 가져온다
    expect(reverted).not.toBe(source);
    expect(findTestSupportUses(DUNGEON_SCENE_FILE, reverted).map((v) => v.reason)).toEqual(["문자열 '../sim/testSupport'"]);
  });
});
