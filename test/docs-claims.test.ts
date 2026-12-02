import assert from 'node:assert/strict';
import test from 'node:test';

const { findStaleClaims } = await import(
  new URL('../scripts/check-docs-claims.mjs', import.meta.url).href
);

type Truth = {
  version: string;
  ruleCount: number;
  coverage: { line: number; branch: number; function: number };
  budgetSeconds: number;
};

const truth: Truth = {
  version: '1.0.4',
  ruleCount: 32,
  coverage: { line: 95, branch: 85, function: 92 },
  budgetSeconds: 25,
};

function scan(text: string, file = 'README.md') {
  return findStaleClaims([{ file, text }], truth);
}

test('docs claims: statements that agree with the code are not problems', () => {
  const { problems, verified } = scan(
    [
      'npx --yes @voidh4x0r/slopgate@1.0.4 .',
      '32 rules across Python, TypeScript/JavaScript, Go and Rust.',
      '共 32 条规则',
      'npm test runs the full suite',
      'enforces line 95%, branch 85% and function 92% over `src/`',
      'line 95 / branch 85 / function 92 thresholds',
      'the performance guard treats **25 s** for the CPython corpus as the hard ceiling',
      'fails on a CPython scan over 25 seconds',
      'The latest published npm release is `1.0.4`.',
    ].join('\n'),
  );
  assert.deepEqual(problems, []);
  assert.equal(verified.pins, 1);
  assert.equal(verified.rules, 2);
  assert.equal(verified.coverage, 2);
  assert.equal(verified.budgets, 2);
  assert.equal(verified.releases, 1);
});

test('docs claims: a pin for another release is stale', () => {
  const { problems } = scan('npx --yes @voidh4x0r/slopgate@1.0.3 .');
  assert.equal(problems.length, 1);
  assert.match(problems[0].claim, /pins @voidh4x0r\/slopgate@1\.0\.3/);
  assert.match(problems[0].fix, /1\.0\.4/);
});

test('docs claims: the latest-published sentence is checked too', () => {
  const { problems } = scan('The latest published npm release is `1.0.2`; 1.0.2 is historical.', 'SECURITY.md');
  assert.equal(problems.length, 1);
  assert.match(problems[0].claim, /calls 1\.0\.2 the latest published release/);
});

test('docs claims: a wrong rule count fails in English and in Chinese', () => {
  const english = scan('33 rules across four languages.');
  assert.equal(english.problems.length, 1);
  assert.match(english.problems[0].claim, /says 33 rules/);

  const chinese = scan('共 33 条规则');
  assert.equal(chinese.problems.length, 1);
  assert.match(chinese.problems[0].claim, /says 33 条规则/);
});

test('docs claims: one wrong coverage threshold is enough to fail', () => {
  const { problems } = scan('enforces line 95%, branch 80% and function 92% over `src/`');
  assert.equal(problems.length, 1);
  assert.match(problems[0].claim, /branch 80/);
  assert.doesNotMatch(problems[0].claim, /line 95/);
});

test('docs claims: a stale CPython budget fails', () => {
  const { problems } = scan('the guard fails on a CPython scan over 20 seconds');
  assert.equal(problems.length, 1);
  assert.match(problems[0].claim, /quotes a 20 s CPython budget/);
});

test('docs claims: a restated test count is refused, not verified', () => {
  const { problems } = scan('npm test  # 488 tests; test:sandbox skips the git-diff test');
  assert.equal(problems.length, 1);
  assert.match(problems[0].claim, /restates the number of tests/);
});

test('docs claims: history keeps the numbers it shipped with', () => {
  const changelog = scan('# 1.0.3\n- 478 tests.\n- 28 rules.', 'CHANGELOG.md');
  assert.deepEqual(changelog.problems, []);

  const roadmap = scan('- [x] v0.1 — 14 rules, Python + TS/JS\n- [x] v0.3.0 — 6 rules');
  assert.deepEqual(roadmap.problems, []);
});

test('docs claims: the files are reported with a line number', () => {
  const { problems } = scan('ok\n\nnpx --yes @voidh4x0r/slopgate@1.0.3 .', 'docs/integrations.md');
  assert.equal(problems[0].file, 'docs/integrations.md');
  assert.equal(problems[0].line, 3);
});
