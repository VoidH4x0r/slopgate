#!/usr/bin/env node
/**
 * Reproducible precision benchmark.
 *
 *   node scripts/benchmark.mjs --corpus cpython=C:/Python3/Lib
 *   node scripts/benchmark.mjs --corpus cpython=... --out benchmark/results.json --report benchmark/report.md
 *
 * Requires `npm run build` first: it measures the artifact users actually run.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { open, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findingFingerprint } from '../dist/baseline.js';
import { DEFAULT_CONFIG } from '../dist/config.js';
import { scanProject } from '../dist/engine.js';
import { compareDurations } from './benchmark-perf.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');

function parseArgs(argv) {
  const options = { corpora: [], out: 'benchmark/results.json', report: 'benchmark/report.md', labels: 'benchmark/labels.json', seeded: 'benchmark/seeded.json', maxRegression: undefined, include: undefined };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--corpus') {
      const value = argv[i + 1] ?? '';
      i += 1;
      const [name, dir] = value.split('=');
      if (!name || !dir) throw new Error('--corpus expects name=/path');
      options.corpora.push({ name, dir });
    } else if (token === '--include') {
      options.include = argv[++i];
    } else if (token === '--out') { options.out = argv[++i]; }
    else if (token === '--report') { options.report = argv[++i]; }
    else if (token === '--labels') { options.labels = argv[++i]; }
    else if (token === '--seeded') { options.seeded = argv[++i]; }
    else if (token === '--max-regression') {
      const value = Number(argv[++i]);
      if (!Number.isFinite(value) || value < 0) throw new Error('--max-regression expects a non-negative percentage');
      options.maxRegression = value;
    }
    else if (token === '--help' || token === '-h') { console.log('usage: node scripts/benchmark.mjs --corpus name=/path [--corpus ...] [--include glob] [--out file] [--report file] [--max-regression percent]'); process.exit(0); }
    else throw new Error(`unknown option: ${token}`);
  }
  if (options.corpora.length === 0) throw new Error('at least one --corpus name=/path is required');
  return options;
}

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'out', 'target', 'venv', '.venv', '__pycache__', '.mypy_cache', 'site-packages', 'coverage']);
const SOURCE_EXT = /\.(py|pyi|ts|tsx|mts|cts|js|jsx|mjs|cjs|go|rs)$/;

async function countLines(dir) {
  const collected = [];
  async function walk(current) {
    let entries;
    try {
      entries = await readdir(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const abs = path.join(current, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) await walk(abs);
        continue;
      }
      if (!SOURCE_EXT.test(entry.name) || entry.name.endsWith('.d.ts') || entry.name.endsWith('.min.js')) continue;
      try {
        const handle = await open(abs, 'r');
        try {
          const info = await handle.stat();
          if (info.size > 1024 * 1024) continue;
          collected.push({
            relative: path.relative(dir, abs).replace(/\\/g, '/'),
            text: await handle.readFile({ encoding: 'utf8' }),
          });
        } finally {
          await handle.close();
        }
      } catch {
        continue;
      }
    }
  }
  await walk(dir);
  // Sort by relative path and normalize CRLF so a Windows and a Linux checkout
  // of the same tree produce the same identity. Directory enumeration order is
  // not stable across filesystems.
  collected.sort((a, b) => (a.relative < b.relative ? -1 : a.relative > b.relative ? 1 : 0));
  let lines = 0;
  const hash = createHash('sha256');
  for (const entry of collected) {
    lines += entry.text.split(/\r?\n/).length;
    // Identity without leaking absolute paths: same tree => same digest.
    hash.update(entry.relative);
    hash.update('\0');
    hash.update(entry.text.replace(/\r\n?/g, '\n'));
    hash.update('\0');
  }
  // Truncated SHA-256: enough to identify a corpus without a 128-character column.
  return { files: collected.length, lines, digest: hash.digest('hex').slice(0, 16) };
}

async function readPackage(dir) {
  try {
    const parsed = JSON.parse(await readFile(path.join(dir, 'package.json'), 'utf8'));
    if (typeof parsed.name === 'string' && typeof parsed.version === 'string') {
      return { name: parsed.name, version: parsed.version };
    }
  } catch {
    // Not a Node package (the CPython corpus is the common case).
  }
  return undefined;
}

function loadJson(file, fallback) {
  const abs = path.isAbsolute(file) ? file : path.join(ROOT, file);
  if (!existsSync(abs)) return fallback;
  return JSON.parse(readFileSync(abs, 'utf8'));
}

function summarize(findings) {
  const byRule = {};
  for (const finding of findings) {
    const bucket = (byRule[finding.ruleId] ??= { high: 0, medium: 0, low: 0 });
    bucket[finding.confidence] += 1;
  }
  return byRule;
}

function precisionFor(allFindings, labels) {
  // The published claim is about high confidence only.
  const findings = allFindings.filter((finding) => finding.confidence === 'high');
  const perRule = {};
  const overall = { tp: 0, fp: 0 };
  for (const finding of findings) {
    const label = labels[findingFingerprint(finding)];
    if (!label) continue;
    const bucket = (perRule[finding.ruleId] ??= { tp: 0, fp: 0 });
    if (label.label === 'tp') { bucket.tp += 1; overall.tp += 1; } else if (label.label === 'fp') { bucket.fp += 1; overall.fp += 1; }
  }
  const ratio = (counts) => (counts.tp + counts.fp === 0 ? null : counts.tp / (counts.tp + counts.fp));
  return {
    overall: { ...overall, precision: ratio(overall) },
    byRule: Object.fromEntries(Object.entries(perRule).map(([rule, counts]) => [rule, { ...counts, precision: ratio(counts) }])),
  };
}

async function recallAgainstSeeded(seeded) {
  const corpora = Array.isArray(seeded.corpora)
    ? seeded.corpora
    : [{ fixture: seeded.fixture, expected: seeded.expected }];
  const result = { total: 0, detected: 0, missed: [], byCorpus: [] };
  for (const corpus of corpora) {
    const fixtureRoot = path.join(ROOT, corpus.fixture);
    const scan = await scanProject({ root: fixtureRoot, config: { ...DEFAULT_CONFIG } });
    const found = new Set(scan.findings.map((finding) => `${finding.file}|${finding.ruleId}`));
    const expected = corpus.expected ?? [];
    const hits = expected.filter((entry) => found.has(`${entry.file}|${entry.ruleId}`));
    const missed = expected.filter((entry) => !hits.includes(entry));
    result.total += expected.length;
    result.detected += hits.length;
    result.missed.push(...missed);
    result.byCorpus.push({
      fixture: corpus.fixture,
      total: expected.length,
      detected: hits.length,
      missed,
    });
  }
  return result;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (!existsSync(path.join(ROOT, 'dist', 'engine.js'))) {
    throw new Error('dist/ is missing. Run `npm run build` first.');
  }
  const labels = loadJson(options.labels, {});
  const seeded = loadJson(options.seeded, undefined);
  const packageJson = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const outPath = path.resolve(ROOT, options.out);
  // Read the baseline before the new results overwrite it. The guard is opt-in
  // and only meaningful for repeated runs on the same machine. Reading without
  // an existence check avoids a check-then-read race: a missing file is the only
  // case that means "no previous run", a corrupt one still stops the run.
  let previous;
  try {
    previous = JSON.parse(readFileSync(outPath, 'utf8'));
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  }
  const report = {
    schemaVersion: 2,
    generatedAt: new Date().toISOString(),
    slopgateVersion: packageJson.version,
    nodeVersion: process.version,
    labelsFile: path.relative(ROOT, path.resolve(options.labels)).replaceAll('\\', '/'),
    corpora: [],
  };

  for (const corpus of options.corpora) {
    const started = performance.now();
    const scan = await scanProject({
      root: corpus.dir,
      config: options.include
        ? { ...DEFAULT_CONFIG, include: [options.include] }
        : { ...DEFAULT_CONFIG },
    });
    const durationMs = Math.round(performance.now() - started);
    const loc = await countLines(corpus.dir);
    const pkg = await readPackage(corpus.dir);
    const high = scan.findings.filter((finding) => finding.confidence === 'high');
    report.corpora.push({
      name: corpus.name,
      ...(pkg ? { package: pkg } : {}),
      digest: loc.digest,
      files: scan.stats.files,
      lines: loc.lines,
      durationMs,
      findings: scan.findings.length,
      high: high.length,
      suppressed: scan.suppressedCount,
      parseErrors: scan.stats.parseErrors,
      byRule: summarize(scan.findings),
      precision: precisionFor(scan.findings, labels),
      findingsList: high.map((finding) => ({
        fingerprint: findingFingerprint(finding),
        ruleId: finding.ruleId,
        file: finding.file,
        line: finding.start.line,
        confidence: finding.confidence,
        snippet: finding.snippet,
      })),
    });
  }

  const labeledHigh = new Set(
    report.corpora.flatMap((corpus) => (corpus.findingsList ?? []).map((finding) => finding.fingerprint)),
  );
  report.staleLabels = Object.keys(labels).filter((fingerprint) => !labeledHigh.has(fingerprint));
  report.unlabeledHigh = [...labeledHigh].filter((fingerprint) => !(fingerprint in labels));

  if (seeded) report.recall = await recallAgainstSeeded(seeded);

  const reportPath = path.resolve(ROOT, options.report);
  writeFileSync(outPath, JSON.stringify(report, null, 2) + '\n', 'utf8');
  writeFileSync(reportPath, renderMarkdown(report), 'utf8');

  for (const corpus of report.corpora) {
    const perKloc = corpus.lines > 0 ? ((corpus.high / corpus.lines) * 1000).toFixed(2) : 'n/a';
    const precision = corpus.precision.overall.precision;
    console.log(
      `${corpus.name}: ${corpus.files} files, ${corpus.lines} lines | ${corpus.high} high (${perKloc}/kLOC) | precision ${precision === null ? 'unlabeled' : (precision * 100).toFixed(1) + '%'}`,
    );
  }
  if (report.recall) console.log(`recall (seeded): ${report.recall.detected}/${report.recall.total}`);
  console.log(`wrote ${path.relative(ROOT, outPath)} and ${path.relative(ROOT, reportPath)}`);
  if (options.maxRegression !== undefined) {
    if (!previous) {
      console.log('performance: no previous results file; skipping guard');
    } else {
      const regressions = compareDurations(previous, report, options.maxRegression);
      if (regressions.length > 0) {
        for (const regression of regressions) {
          console.error(
            `performance regression: ${regression.name} ${regression.previousMs}ms -> ${regression.currentMs}ms`,
          );
        }
        process.exitCode = 1;
      } else {
        console.log(`performance: within ${options.maxRegression}% of the previous run`);
      }
    }
  }
  if (report.staleLabels.length > 0) {
    console.warn(`stale labels (no matching high finding): ${report.staleLabels.length}`);
  }
  if (report.unlabeledHigh.length > 0) {
    console.warn(`high findings without a label: ${report.unlabeledHigh.length}`);
  }
}

function percent(value) {
  return value === null || value === undefined ? '—' : `${(value * 100).toFixed(1)}%`;
}

function renderMarkdown(report) {
  const lines = [];
  lines.push('# Benchmark report', '');
  lines.push(`Generated ${report.generatedAt} by \`scripts/benchmark.mjs\` (slopgate ${report.slopgateVersion}, Node ${report.nodeVersion}).`, '');
  lines.push('## Summary', '');
  lines.push('| Corpus | Files | Lines | High findings | High / kLOC | Precision (labeled) | Digest (64-bit) |');
  lines.push('| --- | ---: | ---: | ---: | ---: | ---: | --- |');
  for (const corpus of report.corpora) {
    const perKloc = corpus.lines > 0 ? ((corpus.high / corpus.lines) * 1000).toFixed(2) : '—';
    lines.push(
      `| ${corpus.name} | ${corpus.files} | ${corpus.lines} | ${corpus.high} | ${perKloc} | ${percent(corpus.precision.overall.precision)} | \`${corpus.digest}\` |`,
    );
  }
  lines.push('');
  if (report.staleLabels.length > 0 || report.unlabeledHigh.length > 0) {
    lines.push(
      `Label reconciliation: **${report.staleLabels.length}** stale label(s), **${report.unlabeledHigh.length}** high finding(s) without a label.`,
      '',
    );
  }
  if (report.recall) {
    lines.push('## Recall (seeded defects)', '');
    lines.push(`Detected **${report.recall.detected}/${report.recall.total}** seeded defects.`);
    if (report.recall.missed.length > 0) {
      lines.push('', 'Missed:', '');
      for (const miss of report.recall.missed) lines.push(`- \`${miss.ruleId}\` in \`${miss.file}\``);
    }
    lines.push('');
  }
  for (const corpus of report.corpora) {
    lines.push(`## ${corpus.name}`, '');
    lines.push(
      `Scanned **${corpus.files}** files (**${corpus.lines}** lines) in ${corpus.durationMs} ms; parse errors: **${corpus.parseErrors ?? 0}**.`,
    );
    if (corpus.package) lines.push('', `Package: \`${corpus.package.name}@${corpus.package.version}\`.`);
    lines.push('', `Corpus digest: \`${corpus.digest}\`.`);
    lines.push('');
    lines.push('| Rule | high | medium | low | Labeled | Precision |');
    lines.push('| --- | ---: | ---: | ---: | ---: | ---: |');
    for (const [rule, counts] of Object.entries(corpus.byRule).sort()) {
      const precision = corpus.precision.byRule[rule];
      const labeled = precision ? precision.tp + precision.fp : 0;
      lines.push(
        `| \`${rule}\` | ${counts.high} | ${counts.medium} | ${counts.low} | ${labeled} | ${percent(precision?.precision ?? null)} |`,
      );
    }
    lines.push('');
  }
  lines.push('## Method', '');
  lines.push(
    'Corpora are real checkouts identified by a SHA-256 digest over their scanned files in sorted relative-path order with CRLF normalized to LF, plus the package name/version when a `package.json` exists. `benchmark/results.json` stores the digest, counts and timings, so the run can be compared without publishing absolute paths.',
  );
  lines.push('');
  lines.push(
    `Every distinct \`high\` fingerprint is labeled in \`${report.labelsFile ?? 'benchmark/labels.json'}\` as \`tp\` (the described pattern is present in the code as written) or \`fp\` (the report is misleading). Labels are per fingerprint, not per occurrence: identical snippets in one file share a label. Precision is \`tp / (tp + fp)\` over labeled findings; the report also states how many high findings are unlabeled and how many labels are stale.`,
  );
  lines.push('');
  lines.push(
    'These labels were produced while iterating on the same corpus, so precision is a development-set measurement, not a held-out estimate. The labels and the harness are published so a reviewer can dispute any of them; label removals and additions are recorded in the changelog.',
  );
  lines.push('');
  if (report.corpora.some((corpus) => corpus.name.includes('cpython'))) {
    lines.push(
      'The corpus is deliberately adversarial: CPython\'s own test suite is full of helper functions named `test_*` and intentional no-op implementations, which is where the `noop-test` false positives come from.',
    );
    lines.push('');
  }
  return lines.join('\n');
}

await main();
