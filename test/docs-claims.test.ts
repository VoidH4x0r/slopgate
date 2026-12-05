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
  benchmark: {
    high: number;
    lines: number;
    tp: number;
    fp: number;
    precision: number;
    found: number;
    seeded: number;
    jsFiles: number;
    jsHigh: number;
    aiFiles: number;
    aiHigh: number;
    labels: number;
  };
};

const truth: Truth = {
  version: '1.0.4',
  ruleCount: 32,
  coverage: { line: 95, branch: 85, function: 92 },
  budgetSeconds: 25,
  benchmark: {
    high: 42,
    lines: 1_115_270,
    tp: 41,
    fp: 1,
    precision: (41 / 42) * 100,
    found: 30,
    seeded: 30,
    jsFiles: 601,
    jsHigh: 0,
    aiFiles: 20,
    aiHigh: 13,
    labels: 31,
  },
};

const statusLine =
  '> Status (1.0.4): **42 high-confidence findings across 1,115,270 lines, 97.6% labeled precision (41/42), ' +
  '30/30 seeded defects detected, 0 high findings on 601 JavaScript files, and 13 high findings on a ' +
  '20-file AI-generated regression corpus.**';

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
  assert.equal(verified.benchmark, 0);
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

test('docs claims: the benchmark status line agrees with the recorded run', () => {
  const { problems, verified } = scan(statusLine, 'docs/benchmark.md');
  assert.deepEqual(problems, []);
  assert.equal(verified.benchmark, 1);
});

test('docs claims: a benchmark number that no longer matches fails', () => {
  const { problems } = scan(statusLine.replace('**42 high', '**43 high'), 'docs/benchmark.md');
  assert.equal(problems.length, 1);
  assert.match(problems[0].claim, /says 43 for high-confidence findings/);
  assert.match(problems[0].why, /benchmark\/results\.json records 42/);
  assert.match(problems[0].fix, /write 42/);
});

test('docs claims: the status line version is dated by the code', () => {
  const { problems } = scan(statusLine.replace('(1.0.4)', '(1.0.3)'), 'docs/benchmark.md');
  assert.equal(problems.length, 1);
  assert.match(problems[0].claim, /says 1\.0\.3 for the version the status line describes/);
});

test('docs claims: every restatement of the headline is checked', () => {
  const docs = [
    'Measured on **1,115,270 lines** of real code',
    '| High-confidence findings | **42** (29 CPython + 13 AI-generated) |',
    '| Labeled precision of high-confidence findings | **97.6%** (41/42 manually reviewed) |',
    '| Recall on seeded defects | **30/30** (14 demo + 16 AI-generated) |',
    '| High-confidence findings on 601 JavaScript files (`eslint`) | **0** (no Tape suites) |',
    '**Why is the precision number only 97.6%?** Because 42 high-confidence findings is a small sample.',
    'The published run has 31 labels covering 42 high-finding occurrences.',
    '| Benchmark | 1,115,270 Python/JS/AI lines: 42 high, 97.6% precision, 30/30 seeded; Go: 2,455,171 lines, 0 high |',
    '- 主 benchmark：**1,115,270 行** Python/JS/AI 语料，**42 条 high**，人工标注精度 **97.6%（41/42）**，seeded recall **30/30**。',
  ].join('\n');
  const { problems, verified } = scan(docs);
  assert.deepEqual(problems, []);
  assert.equal(verified.benchmark, 9);
});

test('docs claims: the Go and Rust corpora are not mistaken for the headline', () => {
  const { problems, verified } = scan('Go: 2,455,171 lines, 0 high; Rust: 634,979 lines, 0 high');
  assert.deepEqual(problems, []);
  assert.equal(verified.benchmark, 0);
});

test('docs claims: losing the status line fails instead of passing silently', () => {
  const { problems } = scan('# Benchmark methodology\n\nNo numbers here.\n', 'docs/benchmark.md');
  assert.equal(problems.length, 1);
  assert.equal(problems[0].line, 0);
  assert.match(problems[0].claim, /no longer contains the benchmark status line/);
});

test('docs claims: the status line must be in docs/benchmark.md, not just anywhere', () => {
  const { problems } = findStaleClaims(
    [
      { file: 'docs/benchmark.md', text: '# Benchmark methodology\n' },
      { file: 'README.md', text: statusLine },
    ],
    truth,
  );
  assert.equal(problems.length, 1);
  assert.equal(problems[0].file, 'docs/benchmark.md');
  assert.match(problems[0].claim, /no longer contains the benchmark status line/);
});

test('docs claims: the status line is required only when its file is scanned', () => {
  const { problems } = scan('32 rules across Python, TypeScript/JavaScript, Go and Rust.', 'CONTRIBUTING.md');
  assert.deepEqual(problems, []);
});
