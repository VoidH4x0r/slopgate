import { stat } from 'node:fs/promises';
import * as path from 'node:path';
import { loadBaseline, mergeBaseline, partitionByBaseline } from '../baseline.ts';
import {
  confidenceRank,
  findConfigRoot,
  findGitRoot,
  loadConfig,
  meetsConfidence,
  type Config,
} from '../config.ts';
import { assertSafeRef, diffSince, findRepoRoot, isInDiff } from '../diff.ts';
import { resolveProjectRoot, isProjectDir } from '../deps/paths.ts';
import { scanProject } from '../engine.ts';
import { applyFixes } from '../fix.ts';
import { renderGithub } from '../reporters/github.ts';
import { renderJson } from '../reporters/json.ts';
import { renderPretty } from '../reporters/pretty.ts';
import { renderSarif } from '../reporters/sarif.ts';
import { ALL_RULE_BY_ID, ALL_RULE_METAS } from '../rules/index.ts';
import type { Confidence, Finding } from '../types.ts';
import { DEFAULT_BASELINE, type Options } from './args.ts';
import { type CliIo, warn, writeOut } from './io.ts';
import { readVersion } from './version.ts';

interface ScanRun {
  visible: Finding[];
  stats: Awaited<ReturnType<typeof scanProject>>['stats'];
  suppressed: number;
  baselined: number;
  hidden: number;
  onlyDiff: number;
}

/** Git root, else cwd when it contains the scan target, else the target itself. */
function scopeBoundary(scanBase: string, repoRoot: string | undefined, cwd: string): string {
  if (repoRoot) return repoRoot;
  const relative = path.relative(cwd, scanBase);
  return (
    relative === '' ||
    (!(relative === '..' || relative.startsWith('../') || relative.startsWith('..\\')) &&
      !path.isAbsolute(relative))
  )
    ? cwd
    : scanBase;
}

export async function runScan(options: Options, io: CliIo): Promise<number> {
  if (options.paths.length > 1) {
    throw new Error('only one path is supported; run slopgate once per path');
  }
  if (options.writeBaseline && options.diff) {
    throw new Error('--write-baseline cannot be combined with --diff');
  }
  const target = path.resolve(io.cwd, options.paths[0] ?? '.');
  const targetInfo = await stat(target).catch(() => undefined);
  if (!targetInfo) {
    throw new Error(`path not found: ${target}`);
  }
  const scanBase = targetInfo.isFile() ? path.dirname(target) : target;
  const repoRoot = await findGitRoot(scanBase);
  const scopeRoot = scopeBoundary(scanBase, repoRoot, io.cwd);
  const projectRoot = await resolveProjectRoot(scanBase, scopeRoot);
  // In git, a root config applies to every package. Without git, do not let a
  // parent project's config leak across a nested project boundary.
  const configBoundary = repoRoot ?? projectRoot;
  const configRoot = await findConfigRoot(scanBase, configBoundary);
  const reportRoot = repoRoot ?? scanBase;
  const indexRoot = repoRoot ?? ((await isProjectDir(projectRoot)) ? projectRoot : scanBase);
  const { config, file: configFile } = await loadConfig(configRoot);
  const globRoot = configFile ? configRoot : projectRoot;

  if (options.rules.length > 0) {
    const unknown = options.rules.filter((id) => !ALL_RULE_BY_ID.has(id));
    if (unknown.length > 0) {
      throw new Error(
        `unknown rule id: ${unknown.join(', ')} (run \`slopgate rules\` to list the ${ALL_RULE_METAS.length} rule ids)`,
      );
    }
  }

  if (options.diff !== undefined) {
    // Fail fast, before spawning git, on refs that look like options.
    assertSafeRef(options.diff);
  }

  const merged: Config = {
    ...config,
    include: [...config.include, ...options.include],
    exclude: [...config.exclude, ...options.exclude],
  };
  if (options.confidence) merged.confidence = options.confidence;
  if (options.failOn) merged.failOn = options.failOn;

  const result = await scanProject({
    root: target,
    projectRoot,
    configRoot: globRoot,
    indexRoot,
    lookupRoot: scopeRoot,
    reportRoot,
    config: merged,
    ...(options.rules.length > 0 ? { onlyRules: new Set(options.rules) } : {}),
  });

  for (const message of result.warnings) warn(io, options, message);

  if (result.stats.files === 0) {
    throw new Error(
      `no files matched under ${path.relative(io.cwd, target) || '.'} (check include/exclude patterns)`,
    );
  }

  const baselineRoot = repoRoot ?? scanBase;
  const baselinePath = path.resolve(baselineRoot, options.baseline ?? DEFAULT_BASELINE);
  const explicitWrite = options.writeBaseline;
  if (explicitWrite) {
    const writeTarget = path.resolve(baselineRoot, explicitWrite);
    // Write every finding: replacing a baseline must not silently delete
    // lower-confidence entries that the current display threshold hides.
    const baselineFindings = result.findings;
    // Only replace entries covered by this scan; a subdirectory or --rule run
    // must not discard the rest of the root baseline.
    const baseline = await mergeBaseline(
      writeTarget,
      baselineFindings,
      result.files,
      options.rules.length > 0 ? new Set(options.rules) : undefined,
      baselineRoot,
      new Set(
        Object.entries(merged.rules)
          .filter(([, value]) => value === 'off')
          .map(([ruleId]) => ruleId),
      ),
    );
    writeOut(
      io,
      `wrote ${baselineFindings.length} findings to ${path.relative(io.cwd, writeTarget)} (baseline now ${baseline.entries.length})`,
    );
    return 0;
  }

  let findings: Finding[] = result.findings;
  let onlyDiff = 0;
  if (options.diff !== undefined) {
    const gitRoot = await findRepoRoot(scanBase);
    const set = await diffSince(gitRoot, options.diff);
    const before = findings.length;
    findings = findings.filter((finding) => isInDiff(finding, set));
    onlyDiff = before - findings.length;
  }

  const baseline = (await loadBaseline(baselinePath)) ?? undefined;
  if (baseline === undefined && options.baseline !== undefined) {
    throw new Error(`baseline file not found: ${baselinePath}`);
  }
  // Baseline fingerprints and report paths both use the same root.
  const { fresh, known } = partitionByBaseline(findings, baseline);
  // `--fail-on` below `--confidence` must lower the display threshold too,
  // otherwise the setting can never fail CI (the findings are filtered out).
  const displayConfidence: Confidence =
    merged.failOn === 'none' || confidenceRank(merged.confidence) <= confidenceRank(merged.failOn)
      ? merged.confidence
      : merged.failOn;
  const visible = fresh.filter((finding) => meetsConfidence(finding.confidence, displayConfidence));
  const hidden = fresh.length - visible.length;

  if (options.fix || options.fixDryRun) {
    const visibleSet = new Set(visible);
    const candidates = result.fixes.filter((fix) => visibleSet.has(fix.finding));
    if (candidates.length === 0) {
      if (!options.quiet) io.err('no safe fixes available for the selected findings\n');
    } else {
      const applied = await applyFixes(candidates, { write: options.fix && !options.fixDryRun });
      for (const message of applied.warnings) warn(io, options, message);
      if (!options.quiet) {
        const verb = options.fixDryRun ? 'would fix' : 'fixed';
        io.err(
          `${verb} ${applied.fixedFindings} finding(s) in ${applied.fixedFiles.length} file(s)` +
            (applied.skippedFindings > 0 ? `; skipped ${applied.skippedFindings}` : '') +
            '\n',
        );
      }
      if (!options.fixDryRun && applied.fixedFindings > 0) {
        // Re-scan so positions, baseline and exit code describe the fixed tree.
        return await runScan({ ...options, fix: false, fixDryRun: false }, io);
      }
    }
  }

  const run: ScanRun = {
    visible,
    stats: result.stats,
    suppressed: result.suppressedCount,
    baselined: known.length,
    hidden,
    onlyDiff,
  };

  const version = await readVersion();

  if (options.format === 'json') {
    writeOut(
      io,
      renderJson({
        findings: visible,
        stats: run.stats,
        version,
        reportRoot,
        suppressedByComment: run.suppressed,
        baselined: run.baselined,
        hiddenByConfidence: run.hidden,
      }),
    );
  } else if (options.format === 'sarif') {
    writeOut(io, renderSarif(visible, version));
  } else if (options.format === 'github') {
    writeOut(io, renderGithub(visible, run.stats));
  } else {
    writeOut(
      io,
      renderPretty({
        findings: visible,
        stats: run.stats,
        suppressedByComment: run.suppressed,
        baselined: run.baselined,
        hiddenByConfidence: run.hidden,
        version,
        color: options.color && io.isTTY && !process.env.NO_COLOR,
        quiet: options.quiet,
      }),
    );
    if (options.verbose) {
      const configLabel = configFile
        ? path.relative(io.cwd, path.join(configRoot, configFile))
        : '(none)';
      writeOut(
        io,
        `  config: ${configLabel}  include: ${merged.include.length} pattern(s)  baseline: ${baseline ? path.relative(io.cwd, baselinePath) : '(none)'}` +
          (onlyDiff > 0 ? `  diff-only: ${onlyDiff} finding(s) outside the diff were ignored` : '') +
          '\n',
      );
    }
  }

  const crashed = result.warnings.some((warning) => / crashed(?: |$)/.test(warning));
  if (merged.failOn === 'none') return crashed ? 2 : 0;
  const failing = visible.some((finding) => meetsConfidence(finding.confidence, merged.failOn as Confidence));
  if (failing) return 1;
  return crashed ? 2 : 0;
}
