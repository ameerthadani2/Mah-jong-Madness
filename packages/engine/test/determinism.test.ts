/**
 * The bots decide the same on every JavaScript engine. The phone recomputes every bot move at the end of a
 * hand and shows red when the server's bot moved differently (docs/FAIRNESS.md); the server runs on V8 and
 * phones on Hermes. IEEE 754 fixes the bits of + − × ÷, comparisons and the square root, and every engine we
 * ship on follows it there (abs, min, max, floor, ceil, round and trunc are exact by their definition), but
 * ECMAScript leaves Math.exp, log, pow, ** and the trigonometric functions to each engine, so no file the bots'
 * decisions reach may use those: src/detmath.ts has exact replacements. Nor may it read a clock, format a
 * number by locale or compare strings by locale, import anything from outside src, or reach any of these by
 * another name.
 */
import { readFileSync } from 'node:fs';
import { dirname, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { DETERMINISM_HASH, determinismHash, determinismLines } from './helpers/detpins';
import { testLimit } from './helpers/timing';

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../src');
const readSource = (file: string): string => readFileSync(resolve(SRC, file), 'utf8');

/**
 * Every source file `entries` import, directly or not, as paths relative to src (type-only, dynamic and
 * `require` imports included, either quote style, `./` and `../`). `outside` lists imports that leave src:
 * a relative path above it, or any package or built-in module (`some-math-lib`, `node:process`), whose code
 * the scan cannot see.
 */
function importClosure(entries: readonly string[], read: (file: string) => string = readSource): { files: string[]; outside: string[] } {
  const seen = new Set<string>();
  const outside: string[] = [];
  const queue = [...entries];
  while (queue.length > 0) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    for (const ref of ts.preProcessFile(read(file), true, true).importedFiles) {
      if (!ref.fileName.startsWith('.')) {
        outside.push(`${file} -> ${ref.fileName}`);
        continue;
      }
      let target = posix.normalize(posix.join(posix.dirname(file), ref.fileName));
      if (!target.endsWith('.ts')) target += '.ts';
      if (target.startsWith('../')) outside.push(`${file} -> ${ref.fileName}`);
      else queue.push(target);
    }
  }
  return { files: [...seen].sort(), outside };
}

/** Math functions whose results are exact (IEEE 754 for sqrt and fround; the rest by definition or on integers). */
const EXACT_MATH = new Set(['abs', 'min', 'max', 'floor', 'ceil', 'round', 'trunc', 'sqrt', 'sign', 'imul', 'fround', 'clz32']);

/**
 * Names nothing on the decision path may mention: clocks, timers and other sources of outside state (Date,
 * performance, Temporal, process, crypto, setTimeout, setInterval), locale-dependent formatting and comparison
 * (Intl, toLocaleString, localeCompare), number formatting whose digits a decision could read (toFixed,
 * toPrecision, toExponential), and ways to reach Math or code by another name (globalThis, global, self, window,
 * eval, Function, constructor, Reflect).
 */
const BANNED = new Set([
  'Date',
  'performance',
  'Temporal',
  'process',
  'crypto',
  'setTimeout',
  'setInterval',
  'Intl',
  'toLocaleString',
  'localeCompare',
  'toFixed',
  'toPrecision',
  'toExponential',
  'globalThis',
  'global',
  'self',
  'window',
  'eval',
  'Function',
  'constructor',
  'Reflect',
]);

/** Compiler options for the scan's type information: only the types the language itself has. */
const SCAN_OPTIONS: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, strict: true, noEmit: true, lib: ['lib.es2022.d.ts'], types: [], skipLibCheck: true, allowImportingTsExtensions: true };

/** Library files parsed once and shared by every program the scan builds. */
const libCache = new Map<string, ts.SourceFile | undefined>();

/**
 * A type-checked program over `files` (paths relative to src): read from disk, or from `virtual` (file name to
 * text) for the probes below.
 */
function scanProgram(files: readonly string[], virtual: Readonly<Record<string, string>> = {}): ts.Program {
  const host = ts.createCompilerHost(SCAN_OPTIONS);
  const abs = (f: string) => resolve(SRC, f);
  const byPath = new Map(Object.entries(virtual).map(([f, text]) => [abs(f), text]));
  const getSourceFile = host.getSourceFile.bind(host);
  host.getSourceFile = (name, language, onError) => {
    const text = byPath.get(name);
    if (text !== undefined) return ts.createSourceFile(name, text, language, true);
    if (name.startsWith(SRC)) return getSourceFile(name, language, onError);
    if (!libCache.has(name)) libCache.set(name, getSourceFile(name, language, onError));
    return libCache.get(name);
  };
  const fileExists = host.fileExists.bind(host);
  host.fileExists = (name) => byPath.has(name) || fileExists(name);
  const readFile = host.readFile.bind(host);
  host.readFile = (name) => byPath.get(name) ?? readFile(name);
  return ts.createProgram(files.map(abs), SCAN_OPTIONS, host);
}

/** Whether `t` is a number, or a union of numbers. */
const numberLike = (t: ts.Type): boolean => (t.isUnion() ? t.types.every(numberLike) : (t.flags & ts.TypeFlags.NumberLike) !== 0);

/** A key type made only of numbers and string literals, none of them a banned name or Math. */
const fixedKeys = (t: ts.Type): boolean =>
  t.isUnion() ? t.types.every(fixedKeys) : (t.flags & ts.TypeFlags.NumberLike) !== 0 || (t.isStringLiteral() && t.value !== 'Math' && !BANNED.has(t.value));

/**
 * Functions in files on the path that no decision calls and that may use a banned name: randomHex draws ceremony
 * secrets from the platform's secure generator (globalThis.crypto), never a bot's or the coach's choice.
 */
const OFF_PATH: Readonly<Record<string, readonly string[]>> = { 'sha256.ts': ['randomHex'] };

/** Whether `n` sits inside a function `file` lists in OFF_PATH. */
function offPath(file: string, n: ts.Node): boolean {
  const names = OFF_PATH[file] ?? [];
  for (let p: ts.Node | undefined = n; p; p = p.parent) if (ts.isFunctionDeclaration(p) && p.name && names.includes(p.name.text)) return true;
  return false;
}

/**
 * Uses on the decision path of what may round differently on another engine, as "file:line: text": `**` and
 * `**=`, any mention of Math other than a direct `Math.<exact function>` (so no alias, destructuring, computed
 * member or Math reached through globalThis), any name in BANNED as an identifier, a member or a string anywhere,
 * a computed member whose key is not a number or a fixed string (`x['to' + 'Fixed']`) on anything but a
 * dictionary (a type with a string index), and `toString` with any radix but 10 or 16 (fractions in another radix
 * are left to each engine). A lexical scan cannot see a comparator that returns NaN: the 'finite' check of the
 * pinned numbers below covers Pro's.
 */
function inexact(file: string, program: ts.Program): string[] {
  const source = program.getSourceFile(resolve(SRC, file));
  if (!source) throw new Error(`not in the program: ${file}`);
  const checker = program.getTypeChecker();
  const found: string[] = [];
  const at = (n: ts.Node) => `${file}:${source.getLineAndCharacterOfPosition(n.getStart()).line + 1}: ${n.getText().slice(0, 60)}`;
  const visit = (n: ts.Node): void => {
    if (offPath(file, n)) return;
    if (ts.isBinaryExpression(n) && (n.operatorToken.kind === ts.SyntaxKind.AsteriskAsteriskToken || n.operatorToken.kind === ts.SyntaxKind.AsteriskAsteriskEqualsToken)) found.push(at(n));
    if (ts.isIdentifier(n) || ts.isPrivateIdentifier(n)) {
      const name = n.text;
      const parent = n.parent;
      if (name === 'Math') {
        const direct = ts.isPropertyAccessExpression(parent) && parent.expression === n && EXACT_MATH.has(parent.name.text);
        if (!direct) found.push(at(parent ?? n));
      }
      if (BANNED.has(name)) found.push(at(parent ?? n));
    }
    if (ts.isStringLiteralLike(n) && (n.text === 'Math' || BANNED.has(n.text)) && !ts.isImportDeclaration(n.parent) && !ts.isExportDeclaration(n.parent)) found.push(at(n.parent ?? n));
    if (ts.isElementAccessExpression(n) && !ts.isStringLiteralLike(n.argumentExpression) && !ts.isNumericLiteral(n.argumentExpression)) {
      const key = checker.getTypeAtLocation(n.argumentExpression);
      const dictionary = checker.getIndexInfosOfType(checker.getTypeAtLocation(n.expression)).some((i) => (i.keyType.flags & ts.TypeFlags.String) !== 0);
      if (!numberLike(key) && !(dictionary && !(key.flags & ts.TypeFlags.Any)) && !fixedKeys(key)) found.push(at(n));
    }
    if (ts.isCallExpression(n)) {
      const callee = n.expression;
      const member = ts.isPropertyAccessExpression(callee) ? callee.name.text : ts.isElementAccessExpression(callee) && ts.isStringLiteralLike(callee.argumentExpression) ? callee.argumentExpression.text : '';
      const radix = n.arguments[0];
      if (member === 'toString' && n.arguments.length > 0 && !(n.arguments.length === 1 && ts.isNumericLiteral(radix) && (radix.text === '10' || radix.text === '16'))) found.push(at(n));
    }
    ts.forEachChild(n, visit);
  };
  visit(source);
  return found;
}

describe('the bots decide the same on every JavaScript engine', () => {
  // chooseAction and rankDiscards (bot.ts) for every tier, and the coach and the review, which call them as Pro.
  const path = importClosure(['bot.ts', 'hints.ts', 'review.ts']);
  let pathProgram: ts.Program | undefined;
  const program = () => (pathProgram ??= scanProgram(path.files));
  /** The scan of probe text, as file `name` in src. */
  const probeScan = (name: string, text: string) => inexact(name, scanProgram([name], { [name]: text }));

  it('the decision path is the files bot.ts, hints.ts and review.ts reach, all inside src', () => {
    for (const f of ['bot.ts', 'botEv.ts', 'detmath.ts', 'game.ts', 'hand.ts', 'hints.ts', 'review.ts', 'rules.ts', 'scoring.ts', 'tiles.ts']) expect(path.files).toContain(f);
    expect(path.outside).toEqual([]);
    // Pro values a ready hand's waits with the table's own scorer: scoring.ts and what it reaches are on the path
    // through the model itself, not only through the game.
    const model = importClosure(['botEv.ts']);
    for (const f of ['scoring.ts', 'hand.ts', 'rules.ts', 'meld.ts', 'tiles.ts', 'detmath.ts']) expect(model.files).toContain(f);
    for (const f of model.files) expect(path.files).toContain(f);
  });

  it('no file on it uses Math.exp, log, pow, a trigonometric function, Math.random, **, a clock or locale formatting', () => {
    expect(path.files.flatMap((f) => inexact(f, program()))).toEqual([]);
  }, testLimit(60_000));

  it('the scan finds them where they are, however they are written', () => {
    // rating.ts is not on the decision path and uses Math.pow: the check must see it.
    expect(path.files).not.toContain('rating.ts');
    expect(inexact('rating.ts', scanProgram(['rating.ts'])).length).toBeGreaterThan(0);
    // Each line of the probe reaches something inexact in its own way; each must be flagged on its own line.
    const probe = [
      'const a = Math.exp(x);',
      'const b = x ** 2.5;',
      'y **= 0.5;',
      'const { exp, pow } = Math;',
      'const M = Math;',
      'const c = globalThis.Math.log(x);',
      "const d = (Math as any)['ex' + 'p'](x);",
      "const e = Math['log'](x);",
      'const f = (Math as unknown as { tan(v: number): number }).tan(x);',
      'const g = x.toFixed(3);',
      "const h = x['toPrecision'](3);",
      'const i = x.toLocaleString();',
      'const j = a.localeCompare(b);',
      'const k = new Intl.NumberFormat().format(x);',
      'const l = Date.now();',
      'const m = performance.now();',
      "const n = eval('Math.exp(1)');",
      'const o = Math.random();',
      "const p = new Function('return Math')();",
      'const q = x.toString(3);',
      'const r = process.hrtime();',
      'const s = crypto.getRandomValues(new Uint8Array(4));',
      'const t = Temporal.Now.instant();',
      'setTimeout(() => 0, 1);',
      'const u = setInterval(() => 0, 1);',
      "const v = global['Ma' + 'th'].exp(1);",
      "const w = self['Ma' + 'th'].log(2);",
      "const xx = Object.getOwnPropertyDescriptor(window, 'Ma' + 'th');",
      "const yy = x['to' + 'Fixed'](3);",
      "const zz = x['toLoc' + 'aleString']();",
      "const ab = (() => 0).constructor('return Ma' + 'th.exp(1)')();",
      "const ac = Reflect.get(Object.getPrototypeOf(async () => {}), 'constructor');",
      "const ad = (x as any)[key];",
      "const ae = x['toString'](2);",
    ];
    const declared = 'declare const x: number;\ndeclare const key: string;\ndeclare let y: number;\ndeclare const a: string;\ndeclare const b: string;\n';
    const hits = probeScan('probe.ts', declared + probe.join('\n'));
    const first = declared.split('\n').length;
    for (let i = 0; i < probe.length; i++) expect(hits.some((h) => h.startsWith(`probe.ts:${first + i}:`)), probe[i]).toBe(true);
    // A direct call of an exact function, a name that only contains a banned word, a number or a fixed key, a
    // dictionary lookup, and toString in base 10 or 16 pass.
    const ok = [
      'declare const x: number;',
      'declare const xs: number[];',
      "declare const keys: Record<string, number>;",
      "declare const which: 'a' | 'b';",
      "declare const pair: { a: number; b: number };",
      'declare const k: string;',
      'const a = Math.sqrt(x) + Math.floor(x) + Math.max(1, 2);',
      'const dated = 1;',
      'const f = Math.abs;',
      'const g = xs[x] + xs[0] + pair[which] + keys[k];',
      'const h = x.toString(16) + x.toString(10) + x.toString();',
    ];
    expect(probeScan('ok.ts', ok.join('\n'))).toEqual([]);
  }, testLimit(60_000));

  it('the import closure follows every way of importing', () => {
    const files: Record<string, string> = {
      'a.ts': `import { x } from "./b";\nexport * from './c';\nconst d = await import('./sub/d');`,
      'b.ts': `import type { Y } from './e.ts';`,
      'c.ts': `const f = require("./f");`,
      'sub/d.ts': `import { g } from '../g';\nimport { h } from '../../outside/h';\nimport { exp } from 'some-math-lib';\nimport { hrtime } from 'node:process';`,
      'e.ts': '',
      'f.ts': '',
      'g.ts': '',
    };
    const closure = importClosure(['a.ts'], (f) => files[f]);
    expect(closure.files).toEqual(['a.ts', 'b.ts', 'c.ts', 'e.ts', 'f.ts', 'g.ts', 'sub/d.ts']);
    expect(closure.outside.sort()).toEqual(['sub/d.ts -> ../../outside/h', 'sub/d.ts -> node:process', 'sub/d.ts -> some-math-lib']);
  });

  // Every number Pro's ranking produces on fixed hands (its expected points, deal-in chances and speed, bit for
  // bit) and every choice it makes, hashed (test/helpers/detpins.ts). Recorded on Node; an engine that rounded
  // anything on the decision path differently would change the hash. `npm run detcheck` checks the same hash, and
  // runs under Bun or a Hermes build too (docs/QA.md). An intentional change to Pro changes it: record it again
  // then (the hash the failure prints), after measuring the change (docs/ARCHITECTURE.md).
  it('Pro produces exactly the recorded numbers and choices on 16 fixed hands', () => {
    const { lines, finite } = determinismLines();
    // Every expected value is a finite number, so the ranking's comparator never meets NaN.
    expect(finite).toBe(true);
    expect(lines.length).toBeGreaterThan(5000);
    expect(determinismHash(lines)).toBe(DETERMINISM_HASH);
  }, testLimit(60_000));
});
