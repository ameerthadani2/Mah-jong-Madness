/**
 * What any JavaScript engine must reproduce bit for bit for the bots to decide the same on the server and on a phone
 * (docs/FAIRNESS.md): the pinned results of src/detmath.ts and a hash of every number and choice Pro produces on 16
 * fixed hands. test/detmath.test.ts and test/determinism.test.ts check them under vitest on Node;
 * scripts/detcheck.ts prints and checks them on any engine (Bun, a Hermes build; docs/QA.md). Nothing here uses a
 * Node API, so the script bundles for an engine without one.
 */
import { applyAction, chooseAction, legalActions, newGame, rankDiscards, sha256Hex, type GameState } from '../../src/index';
import { detExp, detLog, detPow, detSigmoid, intPow } from '../../src/detmath';

const view = new DataView(new ArrayBuffer(8));

/** The 64 bits of a double, as 16 hexadecimal digits. */
export function bits16(x: number): string {
  view.setFloat64(0, x);
  return view.getUint32(0).toString(16).padStart(8, '0') + view.getUint32(4).toString(16).padStart(8, '0');
}

/**
 * Exact results, recorded on Node (V8). They follow from the IEEE 754 rules for + − × ÷ and the square root, which
 * every engine we ship on follows, so any of them must reproduce every bit; a difference means a bot could decide
 * differently there.
 */
export const DETMATH_PINS: ReadonlyArray<readonly [string, readonly number[], string]> = [
  ['exp', [-745], '0000000000000001'],
  ['exp', [-700.5], '00c4ff475c68ca02'],
  ['exp', [-40], '3c539792499b1a24'],
  ['exp', [-12.75], '3ec858af84b74310'],
  ['exp', [-3.3], '3fa2e259bb85be85'],
  ['exp', [-1], '3fd78b56362cef38'],
  ['exp', [-0.34], '3fe6c6d28e50ebb6'],
  ['exp', [-1e-9], '3fefffffff768fa1'],
  ['exp', [0], '3ff0000000000000'],
  ['exp', [1e-9], '3ff000000044b830'],
  ['exp', [0.25], '3ff48b5e3c3e8186'],
  ['exp', [0.5], '3ffa61298e1e069c'],
  ['exp', [1], '4005bf0a8b145769'],
  ['exp', [1.0397], '4006a07f99728ef9'],
  ['exp', [2.302585092994046], '4024000000000001'],
  ['exp', [7.5], '409c402b6eb1f6ad'],
  ['exp', [33.3], '42f078401f5a3ec8'],
  ['exp', [88.7], '47ef4705bbffae5c'],
  ['exp', [709.7], '7fed75ae7a50ee14'],
  ['log', [5e-324], 'c0874385446d71c3'],
  ['log', [1e-300], 'c085963447f87fb5'],
  ['log', [1e-9], 'c034b927f32bffb8'],
  ['log', [0.01], 'c0126bb1bbb55515'],
  ['log', [0.3], 'bff34378fcbda721'],
  ['log', [0.5], 'bfe62e42fefa39ef'],
  ['log', [0.7071], 'bfd62e6b3842a25e'],
  ['log', [0.99], 'bf8495453e6fd4bc'],
  ['log', [1], '0000000000000000'],
  ['log', [1.0000001], '3e7ad7f2847b6492'],
  ['log', [1.5], '3fd9f323ecbf984c'],
  ['log', [2], '3fe62e42fefa39ef'],
  ['log', [10], '40026bb1bbb55516'],
  ['log', [1234.5678], '401c7951d51791d7'],
  ['log', [1e300], '4085963447f87fb5'],
  ['pow', [0.01, 2.5], '3ee4f8b588e368f1'],
  ['pow', [0.3, 2.5], '3fa93d32bceafc29'],
  ['pow', [0.5, 2.5], '3fc6a09e667f3bcd'],
  ['pow', [0.937, 2.5], '3feb32141de0544b'],
  ['pow', [0.99, 2.5], '3fef34bbc2837447'],
  ['pow', [0.6, 3], '3fcba5e353f7ced9'],
  ['pow', [0.94, 14], '3fdae9da193f4f02'],
  ['pow', [0.3, 1.6], '3fc2a593bd9b8510'],
  ['pow', [0.85, 3.5], '3fe21e458d1d159f'],
  ['pow', [0.5, -1.5], '4006a09e667f3bcd'],
  ['pow', [2, 0.5], '3ff6a09e667f3bcd'],
  ['intPow', [0.94, 7], '3fe4c0541567e070'],
  ['intPow', [1.1, 20], '401ae8f5bf28c7d6'],
  ['intPow', [3, -2], '3fbc71c71c71c71c'],
  ['sigmoid', [-30], '3d3a56e0c2ac7cbf'],
  ['sigmoid', [-4.2], '3f8e41d8f79f1437'],
  ['sigmoid', [-1], '3fd136561454ba86'],
  ['sigmoid', [0], '3fe0000000000000'],
  ['sigmoid', [0.5], '3fe3eb2fd4d34391'],
  ['sigmoid', [2.25], '3fecf2e5add226b5'],
  ['sigmoid', [17], '3fefffffe9c61cf7'],
];

export const DETMATH_FN: Readonly<Record<string, (...a: number[]) => number>> = {
  exp: detExp,
  log: detLog,
  pow: detPow,
  intPow,
  sigmoid: detSigmoid,
};

/** Each pin as computed on this engine: [name, arguments, bits]. */
export function detmathResults(): Array<[string, number[], string]> {
  return DETMATH_PINS.map(([name, args]) => [name, [...args], bits16(DETMATH_FN[name](...args))]);
}

/** The bits of a double in the determinism hash's own format (two unpadded halves), or '-' when absent. */
function hashBits(x: number | undefined): string {
  if (x === undefined) return '-';
  view.setFloat64(0, x);
  return view.getUint32(0).toString(16) + ':' + view.getUint32(4).toString(16);
}

/**
 * Every number Pro's ranking produces on 16 fixed hands (its expected points, deal-in chances, speed and what a win is
 * worth, which for a ready discard comes from the scorer, bit for bit)
 * and every choice it makes, one line each, and whether every value was finite.
 */
export function determinismLines(): { lines: string[]; finite: boolean } {
  const lines: string[] = [];
  let finite = true;
  for (let h = 0; h < 16; h++) {
    const proSeat = h % 4;
    let s: GameState = newGame(`determinism-${h}`);
    for (let step = 0; s.phase !== 'ended' && step < 3000; step++) {
      for (let seat = 0; seat < 4; seat++) {
        if (legalActions(s, seat).length < 2) continue;
        lines.push(`${h}.${step}.${seat} ${JSON.stringify(chooseAction(s, seat, { seed: `d${seat}`, skill: 'pro' }))}`);
        if (s.phase === 'discard' && s.turn === seat) {
          for (const r of rankDiscards(s, seat, 'pro')) {
            lines.push(`${r.kind} ${hashBits(r.score)} ${hashBits(r.danger)} ${hashBits(r.safety)} ${hashBits(r.speed)} ${hashBits(r.winValue)}`);
            finite &&= Number.isFinite(r.score) && Number.isFinite(r.danger) && Number.isFinite(r.safety) && Number.isFinite(r.winValue!);
          }
        }
      }
      let acted = false;
      for (let seat = 0; seat < 4 && !acted; seat++) {
        const a = chooseAction(s, seat, { seed: `d${seat}`, skill: seat === proSeat ? 'pro' : 'club' });
        if (a) {
          s = applyAction(s, seat, a);
          acted = true;
        }
      }
    }
  }
  return { lines, finite };
}

/** SHA-256 of `determinismLines`, recorded on Node. An intentional change to Pro changes it: record it again then. */
export const DETERMINISM_HASH = '6273b13b70cde3954399b88579ab36959831d6e35cb3fc6d87acf1af08d585be';

/** The hash on this engine. */
export function determinismHash(lines: readonly string[]): string {
  return sha256Hex(lines.join('\n'));
}
