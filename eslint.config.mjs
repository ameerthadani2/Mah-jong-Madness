// Flat ESLint config for the whole monorepo: the TypeScript sources, and the plain .js/.cjs/.mjs build,
// config and end-to-end scripts (the core recommended rules, so a typo or a stale variable fails CI there too).
// The app's own rules over its source (accessibility, Text, tile names, translation keys) follow the shared blocks.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import local from './eslint/local-rules.mjs';

const SCRIPTS = ['**/*.js', '**/*.cjs', '**/*.mjs'];
const UNUSED = { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' };

/** Files this config names one by one. One that has moved fails the run, rather than leaving a rule nothing to read. */
function listed(...paths) {
  const gone = paths.filter((p) => !existsSync(new URL(p, import.meta.url)));
  if (gone.length) throw new Error(`eslint.config.mjs names files that do not exist: ${gone.join(', ')}`);
  return paths;
}

const APP = ['apps/mobile/App.tsx', 'apps/mobile/src/**/*.{ts,tsx}'];
const APP_TESTS = ['apps/mobile/src/**/*.test.{ts,tsx}'];
const LOCALES = fileURLToPath(new URL('apps/mobile/src/i18n/locales', import.meta.url));

// Accessibility, in every app file, tests included.
const FONT_SIZE = "Property:matches([key.name='fontSize'], [key.value='fontSize'])";
const UNDER_11 = 'Literal[value=type(number)][value<11]';
// The `key` property of an element's accessibilityState, on an element with no aria-<key> attribute. (esquery
// mis-nests a chain inside a relative :has(> a > b), so the chain is written outside it.)
const STATE = (key) =>
  `JSXOpeningElement:not(:has(> JSXAttribute[name.name='aria-${key}'])) > JSXAttribute[name.name='accessibilityState'] > JSXExpressionContainer > ObjectExpression > Property[key.name='${key}']`;
const A11Y = [
  {
    // A screen reader announces a control by its role.
    selector: "JSXOpeningElement[name.name=/^Pressable/]:not(:has(> JSXAttribute[name.name='accessibilityRole']))",
    message: 'Give this Pressable an accessibilityRole, so a screen reader says what kind of control it is.',
  },
  {
    // Under another name a Pressable would slip past these rules.
    selector: "ImportSpecifier[imported.name='Pressable'][local.name!='Pressable']",
    message: 'Import Pressable under its own name, so the accessibility rules can see it.',
  },
  {
    // No style sets text under 11 px: as a number, an arm of a condition or fallback, or N * scale. SVG art inside
    // tiles sets fontSize={…} in scaled units, which is not a style and is not checked.
    selector: [
      `${FONT_SIZE} > ${UNDER_11}.value`,
      `${FONT_SIZE} > ConditionalExpression > ${UNDER_11}:not(.test)`,
      `${FONT_SIZE} > LogicalExpression > ${UNDER_11}`,
      `${FONT_SIZE} > BinaryExpression[operator='*'] > ${UNDER_11}.left`,
    ].join(', '),
    message: 'Text under 11 px is too small to read: use 11 or more.',
  },
  {
    // react-native-web ignores accessibilityState, so the web build exposes a checked or selected state only through
    // the matching aria attribute on the same element.
    selector: STATE('checked'),
    message: 'This element states checked in accessibilityState: set aria-checked too, which is what the web build exposes.',
  },
  {
    // The same for a selected state.
    selector: STATE('selected'),
    message: 'This element states selected in accessibilityState: set aria-selected too, which is what the web build exposes.',
  },
];

// Tile names shown in the UI follow the player's locale: a view that passes a fixed one to tileName (so an English
// sentence says 'Best is 北') fails. Tests name tiles in the locale they render in, so they are left out.
const TILE_NAMES = [
  {
    selector: "CallExpression:matches([callee.name='tileName'], [callee.property.name='tileName']) > :matches(Literal[value=type(string)], TemplateLiteral[expressions.length=0]).arguments:not(:first-child)",
    message: "tileName gets a fixed locale here: pass the player's locale (useT().locale), so the tile reads in the language around it.",
  },
  {
    // Under another name its calls would slip past the rule above.
    selector: "ImportSpecifier[imported.name='tileName'][local.name!='tileName']",
    message: 'Import tileName under its own name, so the fixed-locale rule can see its calls.',
  },
];

// The table, Home, Online, Lobby and puzzle screens and their table components: every control is named and reaches
// 44 pt on native, through hitSlop where it is drawn smaller (a full-screen scrim, style={styles.scrim}, needs none).
const OWNED = [
  'apps/mobile/src/components/table/**/*.tsx',
  ...listed(...['Tile', 'TableParts', 'SeatMotion', 'PuzzleView', 'Celebrations', 'puzzles/TurnTableView'].map((f) => `apps/mobile/src/components/${f}.tsx`)),
  ...listed(...['TableScreen', 'HomeScreen', 'OnlineScreen', 'LobbyScreen', 'PuzzleScreens', 'DrillScreen', 'MistakeDrillScreen'].map((f) => `apps/mobile/src/screens/${f}.tsx`)),
];
const OWNED_CONTROLS = [
  {
    selector: "JSXOpeningElement[name.name=/^Pressable/]:not(:has(> JSXAttribute[name.name='accessibilityLabel']))",
    message: 'Name this Pressable with an accessibilityLabel: every control on the table, Home, Online, Lobby and puzzle screens is named.',
  },
  {
    selector:
      "JSXOpeningElement[name.name=/^Pressable/]:not(:has(> JSXAttribute[name.name='hitSlop'])):not(:has(> JSXAttribute[name.name='style'][value.expression.type='MemberExpression'][value.expression.object.name='styles'][value.expression.property.name='scrim']))",
    message: 'Give this Pressable a hitSlop that brings its touch target to 44 pt (only a full-screen scrim, style={styles.scrim}, needs none).',
  },
];

// React Native's own Text, which only components/Text.tsx wraps.
const RN_TEXT = { name: 'react-native', importNames: ['Text'], message: "Draw text with the app's Text (src/components/Text.tsx), not React Native's." };
// What opens a connection to the game server, and the files allowed to call it.
const ONLINE_SESSION = {
  regex: '(^|/)session$',
  importNames: ['createOnlineSession', 'startQuickMatch', 'connectSignaling', 'requestHostedRoom'],
  message: 'Only the screens that consult the online guard may open a game-server session: see ONLINE_ENTRIES in eslint.config.mjs.',
};
const ONLINE_ENTRIES = listed(
  ...['screens/HomeScreen.tsx', 'screens/OnlineScreen.tsx', 'screens/ClubsScreen.tsx', 'screens/QuickMatchScreen.tsx', 'push/PushBridge.tsx'].map((f) => `apps/mobile/src/${f}`),
);

// no-restricted-syntax takes one list per file, and a later block replaces an earlier one's list, so each block names
// every group that applies to its files.
const restrict = (...groups) => ({ 'no-restricted-syntax': ['error', ...groups.flat()] });

// Files in which every string that reads as a key ('namespace.thing') must exist in every locale, not only the keys
// written inside t(...). Listed rather than all files, because elsewhere such a string can be a product id, a file name
// or an engine reason; add a file when it moves to t().
const KEY_FILES = listed(
  ...[
    'screens/TableScreen.tsx',
    'screens/ReviewScreen.tsx',
    'screens/FairnessScreen.tsx',
    'screens/LearnScreen.tsx',
    'screens/DrillScreen.tsx',
    'screens/MistakeDrillScreen.tsx',
    'screens/PuzzleScreens.tsx',
    'screens/AvatarGallery.tsx',
    'components/TableParts.tsx',
    'components/PuzzleView.tsx',
    'components/puzzles/PuzzleParts.tsx',
    'components/puzzles/DefencePuzzleView.tsx',
    'components/puzzles/ClaimPuzzleView.tsx',
    'components/puzzles/ValuePuzzleView.tsx',
    'components/puzzles/RatingPill.tsx',
    'components/puzzles/TurnTableView.tsx',
    'logic/puzzle.ts',
    'screens/HomeScreen.tsx',
    'components/table/ActionBar.tsx',
    'components/table/CallBanner.tsx',
    'components/table/CoachPanel.tsx',
    'components/table/Felt.tsx',
    'components/table/HandRail.tsx',
    'components/table/ResultSheet.tsx',
    'components/table/TableHud.tsx',
    'components/SoundSettings.tsx',
    'components/Ui.tsx',
    'components/Avatars.tsx',
    'themes.ts',
  ].map((f) => `apps/mobile/src/${f}`),
);

// Ids the app turns into keys (t(`table.themes.${id}`)), read from the lists they come from: each names a string in
// every locale. Quick-chat ids live in the net package, which the app shows through table.quickChat.
const KEY_IDS = {
  'apps/mobile/src/themes.ts': [{ key: 'table.themes', ids: "VariableDeclarator[id.name='TABLE_THEMES'] > ArrayExpression > ObjectExpression > Property[key.name='id'] > Literal" }],
  'apps/mobile/src/components/Avatars.tsx': [{ key: 'avatars.names', ids: "VariableDeclarator[id.name='AVATAR_IDS'] ArrayExpression > Literal" }],
  'apps/mobile/src/screens/ReviewScreen.tsx': [{ key: 'review.grade', ids: "VariableDeclarator[id.name='GRADE_STYLE'] > ObjectExpression > Property > Identifier.key" }],
  'apps/mobile/src/logic/rush.ts': [{ key: 'puzzles.rush.outcome', ids: "TSTypeAliasDeclaration[id.name='RushOutcomeKind'] TSLiteralType > Literal" }],
  'packages/net/src/tabletext.ts': [{ key: 'table.quickChat', ids: "VariableDeclarator[id.name='QUICK_CHAT_IDS'] ArrayExpression > Literal" }],
};
listed(...Object.keys(KEY_IDS));

export default tseslint.config(
  {
    ignores: ['**/node_modules/**', '**/dist/**', '**/dist-e2e/**', '**/.expo/**', '**/e2e-shots/**', '.claude/**', '**/*.d.ts'],
  },
  ...tseslint.configs.recommended.map((c) => ({ ...c, ignores: [...(c.ignores ?? []), ...SCRIPTS] })),
  {
    files: ['**/*.ts', '**/*.tsx'],
    plugins: { 'react-hooks': reactHooks },
    rules: {
      ...reactHooks.configs.recommended.rules,
      '@typescript-eslint/no-unused-vars': ['error', UNUSED],
      // The engine and net code use `!` deliberately after explicit phase checks; `any` is confined to tests and transport shims.
      '@typescript-eslint/no-non-null-assertion': 'off',
      '@typescript-eslint/no-explicit-any': 'off',
    },
  },
  {
    files: ['**/*.js', '**/*.cjs'],
    languageOptions: { sourceType: 'commonjs', ecmaVersion: 2023, globals: { ...globals.node } },
    rules: { ...js.configs.recommended.rules, 'no-unused-vars': ['error', UNUSED] },
  },
  {
    // The app's entry point and this file are ES modules.
    files: ['**/*.mjs', 'apps/mobile/index.js'],
    languageOptions: { sourceType: 'module', ecmaVersion: 2023, globals: { ...globals.node } },
    rules: { ...js.configs.recommended.rules, 'no-unused-vars': ['error', UNUSED] },
  },
  {
    // The end-to-end and showcase scripts also run functions inside the page.
    files: ['apps/mobile/e2e/**/*.cjs'],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
  },
  // The app's rules (apps/mobile: App.tsx and src). `local` is this repository's own rules, eslint/local-rules.mjs.
  { plugins: { local } },
  { files: APP, rules: restrict(A11Y) },
  { files: APP, ignores: APP_TESTS, rules: restrict(A11Y, TILE_NAMES) },
  { files: OWNED, rules: restrict(A11Y, OWNED_CONTROLS) },
  { files: OWNED, ignores: APP_TESTS, rules: restrict(A11Y, OWNED_CONTROLS, TILE_NAMES) },
  {
    files: APP,
    ignores: APP_TESTS,
    rules: {
      // Screens and components draw text through the app's Text (src/components/Text.tsx), which gives Chinese the
      // system's heavy face and keeps scoring terms, tile names and numbers with units whole. React Native's own Text
      // would bring back the thin Chinese titles of the showcase review of 20 November. Tests may render it directly.
      // And every way onto the game server goes through the online guard (age answer, block, sign-in): only the files
      // in ONLINE_ENTRIES, each of which consults it, may open an online session or a quick match.
      'no-restricted-imports': ['error', { paths: [RN_TEXT], patterns: [ONLINE_SESSION] }],
    },
  },
  {
    // The ways onto the game server. Each consults the online guard (useOnlineGuard, or onlineEntry outside a render),
    // and its render tests show the guard stopping it; a file added here must do both.
    files: ONLINE_ENTRIES,
    rules: { 'no-restricted-imports': ['error', { paths: [RN_TEXT] }] },
  },
  {
    // The one file that wraps React Native's Text.
    files: ['apps/mobile/src/components/Text.tsx'],
    rules: { 'no-restricted-imports': 'off' },
  },
  {
    // Every key written in t(...) resolves to a string, or plural forms, in every locale: a missing key shows its own
    // path, and a key that names a group of strings renders an object, which fails the screen that shows it.
    // `npm run i18n:check` only compares the locales with each other. Tests and fixtures may use made-up keys.
    files: APP,
    ignores: [...APP_TESTS, 'apps/mobile/src/**/*.fixture.ts'],
    rules: { 'local/translation-keys': ['error', { locales: LOCALES }] },
  },
  {
    // The same, and every key-like string as well, in the files listed in KEY_FILES.
    files: KEY_FILES,
    rules: { 'local/translation-keys': ['error', { locales: LOCALES, literals: true }] },
  },
  // Each list in KEY_IDS, in its own file; a list the selector no longer finds is reported.
  ...Object.entries(KEY_IDS).map(([file, lists]) => ({ files: [file], rules: { 'local/key-ids': ['error', { locales: LOCALES, lists }] } })),
);
