#!/usr/bin/env node
/**
 * Fails when a document restates a fact that this repository can compute and the
 * restatement is out of date.
 *
 * Sources of truth:
 *   package.json              version        -> scoped npx pins, the "latest published" sentence
 *   src/rules/index.ts        ALL_RULE_METAS -> "N rules" / "N 条规则"
 *   package.json              test:coverage  -> "line A / branch B / function C"
 *   scripts/check-performance.mjs            -> the CPython scan budget
 *   benchmark/results.json    corpora        -> the benchmark headline numbers
 *   benchmark/labels.json     label count    -> "N labels covering M high findings"
 *
 * CHANGELOG.md is a dated record, so each entry keeps the numbers that were true
 * when it was written. Roadmap checklist lines (`- [x] v0.x ...`) are historical
 * for the same reason.
 *
 * The benchmark headline is checked against the last recorded run, not a fresh
 * one. `scripts/check-benchmark-drift.mjs` is what keeps results.json honest and
 * it runs weekly; checking the prose here means a rule change that moves the
 * high count fails `verify` as soon as results.json is refreshed, instead of
 * waiting for someone to notice the README table.
 *
 * Test counts are deliberately not restated: the number changes with every added
 * test and cannot be derived without running the suite, so the docs point at
 * `npm test` instead.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ALL_RULE_METAS } from '../src/rules/index.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKIP_DIRS = new Set(['node_modules', 'dist', '.git', '.github', 'fixtures', '项目笔记']);
const TEXT_FILE = /\.(md|ya?ml)$/i;
const HISTORICAL_FILE = new Set(['CHANGELOG.md']);
const HISTORICAL_LINE = /^\s*-\s*\[x\]\s*v\d/;

/**
 * Every place the docs restate the measured benchmark headline. Each pattern is
 * written against one sentence, so a rewritten paragraph stops being checked
 * instead of being checked wrongly. The status line is the exception: it is
 * required, because it is the one copy that states the numbers the benchmark
 * exists to publish.
 */
const BENCHMARK_CLAIMS = [
  {
    id: 'status line',
    requiredIn: 'docs/benchmark.md',
    pattern:
      /Status \((?<version>\d+\.\d+\.\d+)\): \*\*(?<high>\d+) high-confidence findings across (?<lines>[\d,]+) lines, (?<precision>[\d.]+)% labeled precision \((?<tp>\d+)\/(?<reviews>\d+)\), (?<found>\d+)\/(?<seeded>\d+) seeded defects detected, (?<jsHigh>\d+) high findings on (?<jsFiles>[\d,]+) JavaScript files, and (?<aiHigh>\d+) high findings on a (?<aiFiles>\d+)-file AI-generated regression corpus/,
  },
  {
    id: 'README measurement line',
    pattern: /Measured on \*\*(?<lines>[\d,]+) lines\*\*/,
  },
  {
    id: 'README findings row',
    pattern: /High-confidence findings \| \*\*(?<high>\d+)\*\*/,
  },
  {
    id: 'README precision row',
    pattern:
      /Labeled precision of high-confidence findings \| \*\*(?<precision>[\d.]+)%\*\* \((?<tp>\d+)\/(?<reviews>\d+)/,
  },
  {
    id: 'README recall row',
    pattern: /Recall on seeded defects \| \*\*(?<found>\d+)\/(?<seeded>\d+)\*\*/,
  },
  {
    id: 'README JavaScript row',
    pattern: /High-confidence findings on (?<jsFiles>[\d,]+) JavaScript files[^\n]*\| \*\*(?<jsHigh>\d+)\*\*/,
  },
  {
    id: 'README precision FAQ',
    pattern: /precision number only (?<precision>[\d.]+)%\?\*{0,2}\s+Because (?<high>\d+) high-confidence findings/,
  },
  {
    id: 'labels sentence',
    pattern: /has (?<labels>\d+) labels covering (?<high>\d+) high-finding occurrences/,
  },
  {
    id: 'Chinese summary line',
    pattern:
      /主 benchmark：\*\*(?<lines>[\d,]+) 行\*\*[^\n]*?\*\*(?<high>\d+) 条 high\*\*[^\n]*?精度 \*\*(?<precision>[\d.]+)%（(?<tp>\d+)\/(?<reviews>\d+)）\*\*[^\n]*?seeded recall \*\*(?<found>\d+)\/(?<seeded>\d+)\*\*/,
  },
  {
    id: 'roadmap baseline row',
    pattern:
      /\| Benchmark \| (?<lines>[\d,]+) Python\/JS\/AI lines: (?<high>\d+) high, (?<precision>[\d.]+)% precision, (?<found>\d+)\/(?<seeded>\d+) seeded/,
  },
];

const BENCHMARK_FIELD = {
  version: 'the version the status line describes',
  high: 'high-confidence findings',
  lines: 'corpus lines',
  precision: 'labeled precision (%)',
  tp: 'true positives',
  reviews: 'labeled high findings (tp + fp)',
  found: 'seeded defects detected',
  seeded: 'seeded defects',
  jsHigh: 'high findings on JavaScript files',
  jsFiles: 'JavaScript files',
  aiHigh: 'high findings on the AI corpus',
  aiFiles: 'AI corpus files',
  labels: 'labels',
};

function formatBenchmarkValue(field, value) {
  if (field === 'version') return String(value);
  const number = Number(value);
  if (field === 'precision') return number.toFixed(1);
  if (field === 'lines' || field === 'jsFiles') return number.toLocaleString('en-US');
  return String(number);
}

function benchmarkValueMatches(field, quoted, expected) {
  if (field === 'version') return quoted === String(expected);
  if (field === 'precision') return Math.abs(quoted - Math.round(Number(expected) * 10) / 10) < 0.05;
  return quoted === Number(expected);
}

function benchmarkStatusExample(truth) {
  const value = (field) => formatBenchmarkValue(field, truth.benchmark[field]);
  const reviews = truth.benchmark.tp + truth.benchmark.fp;
  return (
    `Status (${truth.version}): **${value('high')} high-confidence findings across ${value('lines')} lines, ` +
    `${value('precision')}% labeled precision (${truth.benchmark.tp}/${reviews}), ` +
    `${value('found')}/${value('seeded')} seeded defects detected, ${value('jsHigh')} high findings on ` +
    `${value('jsFiles')} JavaScript files, and ${value('aiHigh')} high findings on a ${value('aiFiles')}-file ` +
    'AI-generated regression corpus.**'
  );
}

/**
 * @param {Array<{ file: string, text: string }>} docs
 * @param {{ version: string, ruleCount: number, coverage: { line: number, branch: number, function: number }, budgetSeconds: number, benchmark: Record<string, number> }} truth
 */
export function findStaleClaims(docs, truth) {
  const problems = [];
  const verified = { pins: 0, releases: 0, rules: 0, coverage: 0, budgets: 0, benchmark: 0 };
  const matchedBenchmarkClaims = new Map();

  for (const { file, text } of docs) {
    if (HISTORICAL_FILE.has(file)) continue;
    for (const [index, line] of text.split(/\r?\n/).entries()) {
      if (HISTORICAL_LINE.test(line)) continue;
      const at = { file, line: index + 1, text: line.trim() };

      for (const match of line.matchAll(/@voidh4x0r\/slopgate@(\d+\.\d+\.\d+)/g)) {
        verified.pins += 1;
        if (match[1] !== truth.version) {
          problems.push({
            ...at,
            claim: `pins @voidh4x0r/slopgate@${match[1]}`,
            why: `package.json is ${truth.version}, so this pin installs a release the repository does not describe`,
            fix: `replace it with @voidh4x0r/slopgate@${truth.version}`,
            example: `npx --yes @voidh4x0r/slopgate@${truth.version} .`,
          });
        }
      }

      const release = /latest published (?:npm )?(?:release )?(?:is )?`?(\d+\.\d+\.\d+)/.exec(line);
      if (release) {
        verified.releases += 1;
        if (release[1] !== truth.version) {
          problems.push({
            ...at,
            claim: `calls ${release[1]} the latest published release`,
            why: `package.json is ${truth.version}; the sentence makes a claim about the registry that the repository contradicts`,
            fix: `say ${truth.version}, or drop the version from the sentence and link to npm`,
            example: `latest published npm release is \`${truth.version}\``,
          });
        }
      }

      for (const match of line.matchAll(/(\d+)\s+rules\b/g)) {
        verified.rules += 1;
        if (Number(match[1]) !== truth.ruleCount) {
          problems.push({
            ...at,
            claim: `says ${match[1]} rules`,
            why: `ALL_RULE_METAS registers ${truth.ruleCount} rules`,
            fix: `write ${truth.ruleCount} rules`,
            example: `${truth.ruleCount} rules across Python, TypeScript/JavaScript, Go and Rust`,
          });
        }
      }
      for (const match of line.matchAll(/(\d+)\s*条规则/g)) {
        verified.rules += 1;
        if (Number(match[1]) !== truth.ruleCount) {
          problems.push({
            ...at,
            claim: `says ${match[1]} 条规则`,
            why: `ALL_RULE_METAS registers ${truth.ruleCount} rules`,
            fix: `write ${truth.ruleCount} 条规则`,
            example: `共 ${truth.ruleCount} 条规则`,
          });
        }
      }

      const thresholds =
        /\bline (\d+)%?[\s,/]+(?:and\s+)?branch (\d+)%?[\s,/]+(?:and\s+)?function (\d+)%?/.exec(line);
      if (thresholds) {
        verified.coverage += 1;
        const quoted = {
          line: Number(thresholds[1]),
          branch: Number(thresholds[2]),
          function: Number(thresholds[3]),
        };
        const drift = Object.keys(quoted).filter((key) => quoted[key] !== truth.coverage[key]);
        if (drift.length > 0) {
          problems.push({
            ...at,
            claim: `quotes coverage ${drift.map((key) => `${key} ${quoted[key]}`).join(', ')}`,
            why: `package.json test:coverage enforces line ${truth.coverage.line} / branch ${truth.coverage.branch} / function ${truth.coverage.function}`,
            fix: `write line ${truth.coverage.line} / branch ${truth.coverage.branch} / function ${truth.coverage.function}`,
            example: `enforces line ${truth.coverage.line}%, branch ${truth.coverage.branch}% and function ${truth.coverage.function}%`,
          });
        }
      }

      if (/CPython/.test(line) && /(budget|预算|ceiling|over|exceed)/i.test(line)) {
        for (const match of line.matchAll(/(\d+(?:\.\d+)?)\s*(?:s\b|seconds?\b)/g)) {
          verified.budgets += 1;
          if (Number(match[1]) !== truth.budgetSeconds) {
            problems.push({
              ...at,
              claim: `quotes a ${match[1]} s CPython budget`,
              why: `scripts/check-performance.mjs fails the build above ${truth.budgetSeconds} s`,
              fix: `write ${truth.budgetSeconds} s`,
              example: `a CPython scan over ${truth.budgetSeconds} seconds fails the build`,
            });
          }
        }
      }

      if (/\b\d{2,4}\s+tests?\b/.test(line)) {
        problems.push({
          ...at,
          claim: 'restates the number of tests',
          why: 'the count changes with every added test and this check cannot derive it, so a number here is a stale claim waiting to happen',
          fix: 'drop the number and point at the command that prints it',
          example: 'npm test  # the full suite; test:sandbox skips the git-diff integration test',
        });
      }

      for (const claim of BENCHMARK_CLAIMS) {
        const match = claim.pattern.exec(line);
        if (!match) continue;
        verified.benchmark += 1;
        if (!matchedBenchmarkClaims.has(claim)) matchedBenchmarkClaims.set(claim, new Set());
        matchedBenchmarkClaims.get(claim).add(file);
        for (const [field, raw] of Object.entries(match.groups ?? {})) {
          const quoted = field === 'version' ? String(raw) : Number(String(raw).replaceAll(',', ''));
          const expected =
            field === 'version'
              ? truth.version
              : field === 'reviews'
                ? truth.benchmark.tp + truth.benchmark.fp
                : truth.benchmark?.[field];
          if (field !== 'version' && typeof expected !== 'number') {
            throw new Error(`the ${claim.id} pattern names ${field}, which the benchmark truth does not provide`);
          }
          if (benchmarkValueMatches(field, quoted, expected)) continue;
          problems.push({
            ...at,
            claim: `says ${formatBenchmarkValue(field, quoted)} for ${BENCHMARK_FIELD[field]}`,
            why:
              field === 'version'
                ? `package.json is ${truth.version}; the status line dates the numbers it publishes`
                : `benchmark/results.json records ${formatBenchmarkValue(field, expected)} for ${BENCHMARK_FIELD[field]}`,
            fix: `write ${formatBenchmarkValue(field, expected)}`,
            example: benchmarkStatusExample(truth),
          });
        }
      }
    }
  }

  for (const claim of BENCHMARK_CLAIMS) {
    if (!claim.requiredIn) continue;
    if (!docs.some((doc) => doc.file === claim.requiredIn)) continue;
    if (matchedBenchmarkClaims.get(claim)?.has(claim.requiredIn)) continue;
    problems.push({
      file: claim.requiredIn,
      line: 0,
      text: '',
      claim: `no longer contains the benchmark ${claim.id} in the expected shape`,
      why: 'the status line is the one copy that publishes the measured numbers; without it nothing in the docs is checked against the recorded run',
      fix: 'restore the sentence exactly as the pattern expects, or update BENCHMARK_CLAIMS in scripts/check-docs-claims.mjs',
      example: benchmarkStatusExample(truth),
    });
  }

  return { problems, verified };
}

function truthFromRepo() {
  const packageJson = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const coverageScript = packageJson.scripts['test:coverage'];
  const performanceScript = readFileSync(path.join(ROOT, 'scripts', 'check-performance.mjs'), 'utf8');
  const truth = {
    version: packageJson.version,
    ruleCount: ALL_RULE_METAS.length,
    coverage: {
      line: Number(/--test-coverage-lines=(\d+)/.exec(coverageScript)?.[1]),
      branch: Number(/--test-coverage-branches=(\d+)/.exec(coverageScript)?.[1]),
      function: Number(/--test-coverage-functions=(\d+)/.exec(coverageScript)?.[1]),
    },
    budgetSeconds: Number(/SLOPGATE_MAX_CPYTHON_MS \?\? (\d+)/.exec(performanceScript)?.[1]) / 1000,
    benchmark: benchmarkTruthFromRepo(),
  };
  if (typeof truth.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(truth.version)) {
    throw new Error('package.json has no usable version');
  }
  for (const [name, value] of Object.entries({ ...truth.coverage, budgetSeconds: truth.budgetSeconds })) {
    if (typeof value !== 'number' || Number.isNaN(value) || value === 0) {
      throw new Error(`cannot read ${name}; fix the parser first`);
    }
  }
  if (truth.ruleCount === 0) throw new Error('ALL_RULE_METAS is empty');
  return truth;
}

/**
 * The headline numbers of the last recorded benchmark run.
 *
 * The main results file holds the CPython corpus, the nine JavaScript packages
 * and the AI-generated corpus; the JavaScript half is every corpus that is not
 * one of those two named ones. Precision is summed over the labeled high
 * findings of every corpus, so it equals tp / (tp + fp) by construction.
 */
function benchmarkTruthFromRepo() {
  const results = JSON.parse(readFileSync(path.join(ROOT, 'benchmark', 'results.json'), 'utf8'));
  const labels = JSON.parse(readFileSync(path.join(ROOT, 'benchmark', 'labels.json'), 'utf8'));
  const corpora = results.corpora ?? [];
  if (corpora.length === 0) throw new Error('benchmark/results.json has no corpora');

  const sum = (corporaToSum, key) =>
    corporaToSum.reduce((total, corpus) => total + Number(corpus[key] ?? 0), 0);
  const isJavaScript = (corpus) => corpus.name !== 'cpython-stdlib' && corpus.name !== 'ai-generated';
  const javascript = corpora.filter(isJavaScript);
  const ai = corpora.find((corpus) => corpus.name === 'ai-generated');
  const tp = corpora.reduce((total, corpus) => total + Number(corpus.precision?.overall?.tp ?? 0), 0);
  const fp = corpora.reduce((total, corpus) => total + Number(corpus.precision?.overall?.fp ?? 0), 0);

  const truth = {
    high: sum(corpora, 'high'),
    lines: sum(corpora, 'lines'),
    tp,
    fp,
    precision: tp + fp === 0 ? 0 : (tp / (tp + fp)) * 100,
    found: Number(results.recall?.detected ?? 0),
    seeded: Number(results.recall?.total ?? 0),
    jsFiles: sum(javascript, 'files'),
    jsHigh: sum(javascript, 'high'),
    aiFiles: Number(ai?.files ?? 0),
    aiHigh: Number(ai?.high ?? 0),
    labels: Object.keys(labels).length,
  };

  for (const name of ['high', 'lines', 'tp', 'precision', 'found', 'seeded', 'jsFiles', 'aiFiles', 'labels']) {
    if (!Number.isFinite(truth[name]) || truth[name] <= 0) {
      throw new Error(`cannot read the benchmark ${name}; fix the parser first`);
    }
  }
  // A zero is the right answer for these two: the JavaScript half currently has
  // no high finding, and a run with no false positive is the goal.
  for (const name of ['jsHigh', 'fp']) {
    if (!Number.isFinite(truth[name]) || truth[name] < 0) {
      throw new Error(`cannot read the benchmark ${name}; fix the parser first`);
    }
  }
  return truth;
}

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) walk(path.join(dir, entry.name), out);
      continue;
    }
    if (TEXT_FILE.test(entry.name)) out.push(path.join(dir, entry.name));
  }
  return out;
}

function readDocs() {
  return walk(ROOT).map((file) => ({
    file: path.relative(ROOT, file).replaceAll('\\', '/'),
    text: readFileSync(file, 'utf8'),
  }));
}

function main() {
  const truth = truthFromRepo();
  const { problems, verified } = findStaleClaims(readDocs(), truth);

  if (problems.length > 0) {
    console.error(`check-docs-claims: ${problems.length} stale or unfixable claim(s)`);
    for (const problem of problems) {
      const where = problem.line ? `${problem.file}:${problem.line}` : problem.file;
      console.error(`  ${where}: ${problem.claim}`);
      console.error(`      where: ${problem.text ? `"${problem.text.slice(0, 140)}"` : '(the sentence is missing)'}`);
      console.error(`      why:   ${problem.why}`);
      console.error(`      fix:   ${problem.fix}`);
      console.error(`      like:  ${problem.example}`);
    }
    process.exitCode = 1;
    return;
  }

  console.log(
    `check-docs-claims: ${verified.pins} pin(s), ${verified.releases} release claim(s), ` +
      `${verified.rules} rule count(s), ${verified.coverage} coverage triple(s), ${verified.budgets} budget line(s), ` +
      `${verified.benchmark} benchmark headline(s) ` +
      `agree with the code (version ${truth.version}, ${truth.ruleCount} rules, ${truth.budgetSeconds} s budget); ` +
      'no restated test counts',
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(`check-docs-claims: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 2;
  }
}
