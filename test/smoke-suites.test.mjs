// Expose existing standalone assertions to the standard Node test runner.
// Each script starts its own local app or uses a fresh test fixture, with
// isolated environment and captured output. No browser install is needed.
import { test } from 'node:test';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const run = promisify(execFile);
const root = fileURLToPath(new URL('../', import.meta.url));
const env = { ...process.env, NODE_ENV: 'test', TWIGGY_DB_PATH: ':memory:' };
for (const key of ['DATABASE_URL','GEMINI_API_KEY','GROQ_API_KEY','LLM_API_KEY','LLM_MODEL','GEMINI_MODEL','LLM_BASE_URL','VERCEL','VERCEL_URL','PUBLIC_BASE_URL','BASE_URL']) delete env[key];

const scripts = [
  'domain-smoke',
  'projection-smoke',
  'judge-stress',
  'safety-invariants',
  'security-perimeter-smoke',
  'mixed-mode-smoke',
  'question-smoke',
  'gemini-provider-smoke',
  'chat-stream-smoke',
  'manual-checkout-smoke',
  'payment-chat-smoke',
  'repeat-smoke',
  'repeat-isolation-smoke',
  'support-smoke',
  'partner-smoke',
  'guest-catalogue-smoke',
  'compare-smoke',
  'mood-smoke',
  'ranking-smoke',
  'order-stream-smoke',
];
test('local smoke suites', { concurrency: 3, timeout: 240_000 }, async suite => {
  // Limit concurrent servers to avoid overwhelming small CI runners. Start
  // SSE first to overlap its real stream ticks with other assertions.
  const ordered = [scripts.at(-1), ...scripts.slice(0, -1)];
  await Promise.all(ordered.map(name => suite.test(name, { timeout: 90_000 }, async t => {
    try {
      const { stdout, stderr } = await run(process.execPath, ['scripts/' + name + '.mjs'], {
        cwd: root, env: { ...env, ...(name === 'order-stream-smoke' ? { TWIGGY_TEST_FAST_ORDER_STREAM: '1' } : {}) }, timeout: 80_000, maxBuffer: 2_000_000,
      });
      // Retain concise assertion evidence in TAP, including inner judge tests.
      for (const line of (stderr + '\n' + stdout).split('\n')) {
        if (/^PASS|passed(?:[.:]|$)/i.test(line)) t.diagnostic(line);
      }
    } catch (error) {
      throw new Error(name + ' failed:\n' + (error.stderr ?? '') + '\n' + (error.stdout ?? ''), { cause: error });
    }
  })));
});
