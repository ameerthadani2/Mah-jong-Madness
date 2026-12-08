/**
 * Prints and checks, on whatever JavaScript engine runs it, what every engine must reproduce bit for bit for the
 * bots to decide the same on the server and on a phone (docs/FAIRNESS.md): the 55 pinned results of src/detmath.ts
 * and the hash of every number and choice Pro produces on 16 fixed hands (test/helpers/detpins.ts).
 *
 *   npm run detcheck -w @mjm/engine            Node (V8), as CI runs the same pins under vitest
 *   bun packages/engine/scripts/detcheck.ts    Bun (JavaScriptCore)
 *   Hermes: bundle it first (docs/QA.md, Bot determinism on a phone's engine), then run the bundle.
 *
 * It uses no Node API: output goes to console.log, or to print where an engine has no console (the Hermes
 * command line). It ends with "detcheck: ok" when everything matches, and otherwise lists what differs and throws.
 */
import { bits16, DETERMINISM_HASH, determinismHash, determinismLines, DETMATH_PINS, detmathResults } from '../test/helpers/detpins';

type Out = (line: string) => void;
const g = globalThis as unknown as { console?: { log?: Out }; print?: Out };
const out: Out = g.console?.log ? (line) => g.console!.log!(line) : (line) => g.print!(line);

const problems: string[] = [];
const got = detmathResults();
for (let i = 0; i < DETMATH_PINS.length; i++) {
  const [name, args, want] = DETMATH_PINS[i];
  const have = got[i][2];
  out(`${have === want ? 'same' : 'DIFF'} ${name}(${args.join(', ')}) = ${have}${have === want ? '' : ` (pinned ${want})`}`);
  if (have !== want) problems.push(`${name}(${args.join(', ')})`);
}
const { lines, finite } = determinismLines();
const hash = determinismHash(lines);
out(`determinism hash over 16 hands, ${lines.length} lines: ${hash}${hash === DETERMINISM_HASH ? '' : ` (pinned ${DETERMINISM_HASH})`}`);
if (hash !== DETERMINISM_HASH) problems.push('the 16-hand hash');
if (!finite) problems.push('a value that is not finite');
// A canary for the engine itself: the bits of a sum that IEEE 754 fixes.
out(`0.1 + 0.2 = ${bits16(0.1 + 0.2)}`);
if (problems.length > 0) {
  out(`detcheck: ${problems.length} difference(s): ${problems.join('; ')}`);
  throw new Error('detcheck failed');
}
out(`detcheck: ok (${DETMATH_PINS.length} pins and the 16-hand hash match)`);
