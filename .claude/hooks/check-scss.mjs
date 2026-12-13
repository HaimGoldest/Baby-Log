// PostToolUse hook: flags design-system and RTL violations in component SCSS.
//
// Scope: src/app/**/*.scss. src/styles.scss is exempt, because theme values
// belong there. A line carrying `/* scss-ok: <reason> */` is skipped.
//
// Exit codes: 2 sends the findings to Claude (the edit has already landed, so
// Claude fixes it next); 1 reports a fault in this script without blocking;
// 0 means nothing to report.
import { readFileSync } from 'node:fs';

const SCOPE = /(^|\/)src\/app\/.+\.scss$/i;
const OPT_OUT = /scss-ok\s*:/;

const NAMED_COLOURS = [
  'white', 'black', 'red', 'green', 'blue', 'yellow', 'orange', 'purple',
  'pink', 'gray', 'grey', 'brown', 'cyan', 'magenta', 'silver', 'navy', 'teal',
  'maroon', 'olive', 'lime', 'aqua', 'fuchsia', 'gold', 'indigo', 'violet',
  'beige', 'tan', 'coral', 'salmon', 'crimson', 'khaki', 'lavender',
  'turquoise', 'ivory', 'whitesmoke', 'lightgray', 'lightgrey', 'darkgray',
  'darkgrey', 'gainsboro',
];
const HEX = /#[0-9a-f]{3,8}\b/i;
const COLOUR_FN = /\b(rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(/i;
const NAMED = new RegExp(`(^|[\\s,(])(${NAMED_COLOURS.join('|')})(?=$|[\\s,);])`, 'i');

const PHYSICAL_PROPS = new Set([
  'left', 'right',
  'margin-left', 'margin-right', 'padding-left', 'padding-right',
  'border-left', 'border-right', 'border-left-width', 'border-right-width',
  'border-left-color', 'border-right-color', 'border-left-style', 'border-right-style',
  'border-top-left-radius', 'border-top-right-radius',
  'border-bottom-left-radius', 'border-bottom-right-radius',
  'scroll-margin-left', 'scroll-margin-right',
  'scroll-padding-left', 'scroll-padding-right',
]);
const PHYSICAL_VALUE_PROPS = new Set(['text-align', 'float', 'clear']);

const HINTS = {
  colour: 'use an --app-* / --mat-sys-* token, or color-mix() over tokens (add a token to src/styles.scss if none fits)',
  important: 'raise specificity or use a Material token override instead',
  ngDeep: 'give the child component a CSS custom property hook instead',
  letterSpacing: 'never add letter-spacing to Hebrew text',
  physical: 'use the logical property (*-inline-start/end, inset-inline-*, text-align: start/end)',
};

/** Removes comments, keeping line numbers, so prose in comments never matches. */
function stripComments(lines) {
  let inBlock = false;
  return lines.map((line) => {
    let out = '';
    let quote = null;
    let depth = 0;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      const next = line[i + 1];
      if (inBlock) {
        if (ch === '*' && next === '/') { inBlock = false; i++; }
        continue;
      }
      if (quote) {
        out += ch;
        if (ch === quote && line[i - 1] !== '\\') quote = null;
        continue;
      }
      if (ch === '"' || ch === "'") { quote = ch; out += ch; continue; }
      if (ch === '/' && next === '*') { inBlock = true; i++; continue; }
      if (ch === '/' && next === '/' && depth === 0) break;
      if (ch === '(') depth++;
      if (ch === ')') depth = Math.max(0, depth - 1);
      out += ch;
    }
    return out;
  });
}

function findIssues(code) {
  const issues = [];
  if (code.includes('::ng-deep')) issues.push(['::ng-deep', HINTS.ngDeep]);
  if (/!important/i.test(code)) issues.push(['!important', HINTS.important]);

  for (const [, rawProp, rawValue] of code.matchAll(/([a-z-]+)\s*:\s*([^;{}]+)/gi)) {
    const prop = rawProp.toLowerCase();
    const value = rawValue.trim();
    if (HEX.test(value) || COLOUR_FN.test(value) || NAMED.test(value)) {
      issues.push(['colour literal', HINTS.colour]);
    }
    if (prop === 'letter-spacing') issues.push(['letter-spacing', HINTS.letterSpacing]);
    if (
      PHYSICAL_PROPS.has(prop) ||
      (PHYSICAL_VALUE_PROPS.has(prop) && /^(left|right)\b/i.test(value))
    ) {
      issues.push(['physical direction', HINTS.physical]);
    }
  }
  return issues;
}

try {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  const input = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
  const filePath = String(input?.tool_input?.file_path ?? '').replace(/\\/g, '/');
  if (!SCOPE.test(filePath)) process.exit(0);

  const raw = readFileSync(filePath, 'utf8').split(/\r?\n/);
  const code = stripComments(raw);
  const findings = [];

  code.forEach((line, index) => {
    if (OPT_OUT.test(raw[index])) return;
    for (const [check, hint] of findIssues(line)) {
      findings.push(`  ${index + 1}: ${check}  \`${raw[index].trim()}\`\n     -> ${hint}`);
    }
  });

  if (findings.length === 0) process.exit(0);

  const display = filePath.slice(filePath.search(/(^|\/)src\//i)).replace(/^\//, '');
  process.stderr.write(
    `check-scss: ${findings.length} design-system issue(s) in ${display}\n` +
      `${findings.join('\n')}\n` +
      'Fix them, or add /* scss-ok: <reason> */ to a line that is intentional.\n',
  );
  process.exit(2);
} catch (error) {
  process.stderr.write(`check-scss: hook failed and was skipped: ${error?.message ?? error}\n`);
  process.exit(1);
}
