import { mkdir, readFile, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import { findGitRoot, type Config } from '../config.ts';
import type { Options } from './args.ts';
import { type CliIo, warn, writeOut } from './io.ts';

async function exists(file: string): Promise<boolean> {
  try {
    await readFile(file);
    return true;
  } catch {
    return false;
  }
}

/**
 * Deliberately minimal: everything else falls back to the defaults, and a
 * short config is easier to review than a 20-line dump of glob patterns.
 */
const INIT_CONFIG: Partial<Config> = {
  exclude: [],
  rules: {},
  confidence: 'high',
  failOn: 'high',
};

function initConfig(strict: boolean): Partial<Config> {
  return strict ? { ...INIT_CONFIG, confidence: 'medium', failOn: 'medium' } : INIT_CONFIG;
}

const INIT_WORKFLOW = (version: string, target: string, strict: boolean): string => `name: slopgate

on:
  push:
    branches: [main]
  pull_request:

permissions:
  contents: read

jobs:
  slopgate:
    name: slopgate
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - name: Scan for AI slop
        run: npx --yes @voidh4x0r/slopgate@${version} ${target} ${strict ? '--confidence medium --fail-on medium' : '--fail-on high'} --format pretty
`;

export async function runInit(options: Options, io: CliIo, version: string): Promise<number> {
  const requested = path.resolve(io.cwd, options.paths[0] ?? '.');
  // Find the repo root before creating a directory, so `init newdir` does not
  // leave an empty directory when the config belongs at the root.
  const repoRoot = await findGitRoot(requested);
  await mkdir(requested, { recursive: true });
  const workflowRoot = repoRoot ?? requested;
  const relativeTarget = path.relative(workflowRoot, requested).replace(/\\/g, '/');
  const rawTarget = relativeTarget.length > 0 ? `./${relativeTarget}` : '.';
  const workflowTarget = /\s/.test(rawTarget) ? `"${rawTarget}"` : rawTarget;
  const configPath = path.join(requested, '.slopgate.json');
  const workflowPath = path.join(workflowRoot, '.github', 'workflows', 'slopgate.yml');

  if (!options.force && (await exists(configPath))) {
    warn(io, options, `${path.relative(io.cwd, configPath)} already exists (use --force to overwrite)`);
  } else {
    await writeFile(configPath, JSON.stringify(initConfig(options.strict), null, 2) + '\n', 'utf8');
    writeOut(io, `created ${path.relative(io.cwd, configPath)}`);
  }

  if (!options.force && (await exists(workflowPath))) {
    warn(io, options, `${path.relative(io.cwd, workflowPath)} already exists (use --force to overwrite)`);
  } else {
    await mkdir(path.dirname(workflowPath), { recursive: true });
    await writeFile(workflowPath, INIT_WORKFLOW(version, workflowTarget, options.strict), 'utf8');
    writeOut(io, `created ${path.relative(io.cwd, workflowPath)}`);
  }

  const policy = options.strict
    ? '--confidence medium --fail-on medium'
    : '--fail-on high';
  writeOut(
    io,
    `next: npx @voidh4x0r/slopgate ${workflowTarget} ${policy} --write-baseline, then commit the baseline`,
  );
  return 0;
}
