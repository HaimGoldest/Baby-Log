// PostToolUse hook: runs ESLint on the .ts or .html file Claude just edited.
//
// Uses the same config as `npx ng lint`, invoked through node directly (no
// npx start-up cost). No --fix: Claude sees the problem and fixes it itself,
// so nothing is rewritten silently in the diff.
//
// Exit codes: 2 sends ESLint's report to Claude; 1 reports a fault in this
// script or in ESLint itself without blocking; 0 means the file is clean.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';

const SCOPE = /(^|\/)src\/.+\.(ts|html)$/i;

try {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  const input = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
  const filePath = String(input?.tool_input?.file_path ?? '').replace(/\\/g, '/');
  if (!SCOPE.test(filePath)) process.exit(0);

  const root = (process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd()).replace(/\\/g, '/');
  const target = isAbsolute(filePath) ? filePath : join(root, filePath);
  const eslint = join(root, 'node_modules', 'eslint', 'bin', 'eslint.js');
  if (!existsSync(target) || !existsSync(eslint)) process.exit(0);

  const result = spawnSync(process.execPath, [eslint, '--no-warn-ignored', target], {
    cwd: root,
    encoding: 'utf8',
    timeout: 55_000,
  });
  const display = filePath.slice(filePath.search(/(^|\/)src\//i)).replace(/^\//, '');

  if (result.status === 0) process.exit(0);
  if (result.status === 1) {
    process.stderr.write(
      `lint-file: ESLint found problems in ${display}\n` +
        `${(result.stdout + result.stderr).trim()}\n` +
        'Fix them now; the same rules fail `npx ng lint`.\n',
    );
    process.exit(2);
  }
  process.stderr.write(
    `lint-file: ESLint could not run on ${display} and was skipped ` +
      `(exit ${result.status ?? result.signal}): ${(result.stderr || result.error?.message || '').trim()}\n`,
  );
  process.exit(1);
} catch (error) {
  process.stderr.write(`lint-file: hook failed and was skipped: ${error?.message ?? error}\n`);
  process.exit(1);
}
