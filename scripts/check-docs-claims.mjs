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
 *
 * CHANGELOG.md is a dated record, so each entry keeps the numbers that were true
 * when it was written. Roadmap checklist lines (`- [x] v0.x ...`) are historical
 * for the same reason.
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
 * @param {Array<{ file: string, text: string }>} docs
 * @param {{ version: string, ruleCount: number, coverage: { line: number, branch: number, function: number }, budgetSeconds: number }} truth
 */
export function findStaleClaims(docs, truth) {
  const problems = [];
  const verified = { pins: 0, releases: 0, rules: 0, coverage: 0, budgets: 0 };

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
    }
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
      console.error(`  ${problem.file}:${problem.line}: ${problem.claim}`);
      console.error(`      where: "${problem.text.slice(0, 140)}"`);
      console.error(`      why:   ${problem.why}`);
      console.error(`      fix:   ${problem.fix}`);
      console.error(`      like:  ${problem.example}`);
    }
    process.exitCode = 1;
    return;
  }

  console.log(
    `check-docs-claims: ${verified.pins} pin(s), ${verified.releases} release claim(s), ` +
      `${verified.rules} rule count(s), ${verified.coverage} coverage triple(s), ${verified.budgets} budget line(s) ` +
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
