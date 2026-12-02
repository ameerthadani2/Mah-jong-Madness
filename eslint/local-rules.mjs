// Lint rules of this repository that need more than a selector: they check translation keys in the app's source
// against its locale files (apps/mobile/src/i18n/locales/<locale>/<namespace>.json). eslint.config.mjs says where each
// applies.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const PLURAL_FORMS = new Set(['zero', 'one', 'other']);

/** Each locale's strings by namespace, read again only after a locale file changes (an editor keeps ESLint running). */
const cache = new Map();
function loadLocales(dir) {
  const locales = readdirSync(dir).filter((name) => statSync(join(dir, name)).isDirectory()).sort();
  const files = locales.flatMap((locale) => readdirSync(join(dir, locale)).filter((f) => f.endsWith('.json')).map((f) => [locale, f]));
  const stamp = files.map(([locale, f]) => `${locale}/${f}@${statSync(join(dir, locale, f)).mtimeMs}`).join('\n');
  if (cache.get(dir)?.stamp !== stamp) {
    const trees = Object.fromEntries(locales.map((locale) => [locale, {}]));
    for (const [locale, f] of files) {
      const path = join(dir, locale, f);
      try {
        trees[locale][f.slice(0, -'.json'.length)] = JSON.parse(readFileSync(path, 'utf8'));
      } catch (e) {
        throw new Error(`${path}: ${e.message}`);
      }
    }
    // English is the default locale; its files name the namespaces.
    if (!trees.en) throw new Error(`no en locale under ${dir}`);
    cache.set(dir, { stamp, trees, namespaces: new Set(Object.keys(trees.en)) });
  }
  return cache.get(dir);
}

/** What a key names in one locale: 'string', 'plural' (zero/one/other forms), 'group' or 'missing'. */
function lookup(tree, key) {
  let node = tree;
  for (const part of key.split('.')) {
    if (!node || typeof node !== 'object' || !Object.hasOwn(node, part)) return 'missing';
    node = node[part];
  }
  if (typeof node === 'string') return 'string';
  return node && typeof node === 'object' && Object.keys(node).every((k) => PLURAL_FORMS.has(k)) ? 'plural' : 'group';
}

/** The locales in which `key` is not one of `kinds`, by what it is there instead. */
function failures(trees, key, kinds) {
  const out = new Map();
  for (const [locale, tree] of Object.entries(trees)) {
    const kind = lookup(tree, key);
    if (!kinds.includes(kind)) out.set(kind, [...(out.get(kind) ?? []), locale]);
  }
  return out;
}

/**
 * The keys an argument can be: a string, either arm of a condition or a fallback, or a template whose parts are such.
 * A template with a part that cannot be known gives its text up to that part, marked not whole.
 */
function candidates(node) {
  switch (node.type) {
    case 'Literal':
      return typeof node.value === 'string' ? [{ node, text: node.value, whole: true }] : [];
    case 'TemplateLiteral': {
      let out = [{ text: node.quasis[0].value.cooked, whole: true }];
      node.expressions.forEach((expression, i) => {
        const parts = candidates(expression).filter((p) => p.whole);
        const after = node.quasis[i + 1].value.cooked;
        out = out.flatMap((c) => (!c.whole ? [c] : parts.length ? parts.map((p) => ({ text: c.text + p.text + after, whole: true })) : [{ text: c.text, whole: false }]));
      });
      return out.map((c) => ({ ...c, node }));
    }
    case 'ConditionalExpression':
      return [...candidates(node.consequent), ...candidates(node.alternate)];
    case 'LogicalExpression':
      return [...candidates(node.left), ...candidates(node.right)];
    case 'TSAsExpression':
    case 'TSSatisfiesExpression':
    case 'TSNonNullExpression':
      return candidates(node.expression);
    default:
      return [];
  }
}

const localesOption = { type: 'string', description: 'The directory that holds one folder of JSON files per locale.' };
const list = (locales) => [...locales].join(' and ');

/**
 * t('a.b'), its alias in `const { t: tr } = useT()` and i18n.t('a.b'): every key written in the first argument resolves
 * to a string or plural forms in every locale. With `literals`, every other string that reads as a key
 * ('namespace.thing') must exist too, as a string or a group.
 */
const translationKeys = {
  meta: {
    type: 'problem',
    docs: { description: 'Translation keys written in the source exist in every locale' },
    schema: [
      {
        type: 'object',
        properties: { locales: localesOption, literals: { type: 'boolean' } },
        required: ['locales'],
        additionalProperties: false,
      },
    ],
    messages: {
      missing: '{{call}} is missing in {{locales}}: the screen would show the key itself.',
      group: '{{call}} names a group of strings in {{locales}}, not a string: the screen would get an object and fail.',
      noGroup: '{{call}} picks a string from {{group}}, which is {{what}} in {{locales}}.',
      literal: "'{{key}}' reads as a translation key but is missing in {{locales}}.",
    },
  },
  create(context) {
    const { locales: dir, literals = false } = context.options[0];
    const translators = new Set(['t']);
    const calls = [];
    const strings = [];
    return {
      // `const { t: tr } = useT()`: tr is t under another name.
      'ObjectPattern > Property[key.name="t"][value.type="Identifier"]'(node) {
        translators.add(node.value.name);
      },
      CallExpression(node) {
        if (node.arguments.length) calls.push(node);
      },
      Literal(node) {
        if (literals && typeof node.value === 'string') strings.push({ node, text: node.value });
      },
      'TemplateLiteral[expressions.length=0]'(node) {
        if (literals) strings.push({ node, text: node.quasis[0].value.cooked });
      },
      'Program:exit'() {
        const isT = (c) => (c.type === 'Identifier' && translators.has(c.name)) || (c.type === 'MemberExpression' && !c.computed && c.property.name === 't');
        const tCalls = calls.filter((call) => isT(call.callee));
        if (!tCalls.length && !strings.length) return;
        const { trees, namespaces } = loadLocales(dir);
        // 'engine.' keys come from the engine package, and a string outside the app's namespaces is not a key.
        const known = (key) => namespaces.has(key.split('.')[0]);
        // The strings checked here as keys; with `literals` every other string is checked below, a key compared in
        // t()'s condition included.
        const asKeys = new Set();
        for (const call of tCalls) {
          const name = context.sourceCode.getText(call.callee);
          for (const { node, text, whole } of candidates(call.arguments[0])) {
            asKeys.add(node);
            if (whole) {
              if (!known(text)) continue;
              const shown = `${name}('${text}')`;
              for (const [kind, locales] of failures(trees, text, ['string', 'plural'])) {
                context.report({ node, messageId: kind === 'missing' ? 'missing' : 'group', data: { call: shown, locales: list(locales) } });
              }
            } else {
              // A key built at run time: the group it picks from must exist.
              const group = text.slice(0, text.lastIndexOf('.'));
              if (!group || !known(group)) continue;
              const shown = `${name}(\`${text}…\`)`;
              for (const [kind, locales] of failures(trees, group, ['group', 'plural'])) {
                context.report({ node, messageId: 'noGroup', data: { call: shown, group, what: kind === 'missing' ? 'missing' : 'a single string', locales: list(locales) } });
              }
            }
          }
        }
        for (const { node, text } of strings) {
          const m = /^(\w+)\.[\w.]+$/.exec(text);
          if (!m || !namespaces.has(m[1]) || asKeys.has(node)) continue;
          const missing = failures(trees, text, ['string', 'plural', 'group']).get('missing');
          if (missing) context.report({ node, messageId: 'literal', data: { key: text, locales: list(missing) } });
        }
      },
    };
  },
};

/**
 * Ids that the app turns into a key (t(`table.themes.${id}`)): each id the given selector finds in a file names a
 * string at `<key>.<id>` in every locale. A selector that finds nothing is reported, so a moved list is not silently
 * left unchecked.
 */
const keyIds = {
  meta: {
    type: 'problem',
    docs: { description: 'Ids that become part of a translation key each name a string in every locale' },
    schema: [
      {
        type: 'object',
        properties: {
          locales: localesOption,
          lists: {
            type: 'array',
            minItems: 1,
            items: {
              type: 'object',
              properties: { key: { type: 'string' }, ids: { type: 'string', description: 'A selector for the strings or object keys that are the ids.' } },
              required: ['key', 'ids'],
              additionalProperties: false,
            },
          },
        },
        required: ['locales', 'lists'],
        additionalProperties: false,
      },
    ],
    messages: {
      missing: "{{key}} is not a string in {{locales}}: the screen that shows the id '{{id}}' would show the key itself.",
      none: 'Found no ids for {{key}}.* in this file (selector: {{ids}}): the list has moved, and eslint.config.mjs should follow it.',
      notString: 'An id for {{key}}.* should be a string or a plain object key.',
    },
  },
  create(context) {
    const { locales: dir, lists } = context.options[0];
    const found = lists.map(() => 0);
    let trees;
    const visitors = {
      'Program:exit'(program) {
        lists.forEach(({ key, ids }, i) => {
          if (!found[i]) context.report({ node: program, messageId: 'none', data: { key, ids } });
        });
      },
    };
    lists.forEach(({ key, ids }, i) => {
      visitors[ids] = (node) => {
        found[i]++;
        // An id is a string, or the name of an object's key (`best: { … }`).
        const id = node.type === 'Identifier' ? node.name : node.type === 'Literal' && typeof node.value === 'string' ? node.value : null;
        if (id === null) return context.report({ node, messageId: 'notString', data: { key } });
        const full = `${key}.${id}`;
        trees ??= loadLocales(dir).trees;
        const wrong = [...failures(trees, full, ['string']).values()].flat();
        if (wrong.length) context.report({ node, messageId: 'missing', data: { key: full, id, locales: list(wrong) } });
      };
    });
    return visitors;
  },
};

export default {
  meta: { name: 'local' },
  rules: { 'translation-keys': translationKeys, 'key-ids': keyIds },
};
