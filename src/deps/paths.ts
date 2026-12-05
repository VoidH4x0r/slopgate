import { stat } from 'node:fs/promises';
import * as path from 'node:path';
import type { Dirent } from 'node:fs';
import { exists, readDirSafe, readIfExists, tryParseJson } from './fs.ts';

/**
 * Which directory is the project root: the manifest each language uses, and the
 * upward walk from a file or a nested `src/` to the nearest owner.
 */

export const PYTHON_MANIFESTS = [
  'pyproject.toml', 'setup.py', 'setup.cfg', 'Pipfile', 'requirements.txt',
  'requirements.in', 'requirements-dev.txt', 'requirements_dev.txt', 'dev-requirements.txt',
  'requirements/all.txt', 'requirements/base.txt', 'requirements/dev.txt', 'requirements/prod.txt',
  'requirements/main.txt', 'requirements/test.txt', 'requirements/tests.txt',
  'dev-requirements.txt', 'test-requirements.txt', 'prod-requirements.txt',
  'environment.yml', 'environment.yaml',
];

export const PROJECT_MARKERS = [...PYTHON_MANIFESTS, 'package.json', 'go.mod', 'Cargo.toml'];

async function hasProjectMarker(dir: string): Promise<boolean> {
  for (const marker of PROJECT_MARKERS) {
    if (marker === 'package.json') {
      const text = await readIfExists(path.join(dir, marker));
      const pkg = text ? (tryParseJson(text) as Record<string, unknown> | undefined) : undefined;
      if (!pkg || typeof pkg !== 'object') continue;
      // A package.json containing only `{ "type": "commonjs" }` is a module
      // scope marker, not a project root.
      if (
        typeof pkg.name === 'string' ||
        ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies', 'workspaces'].some(
          (field) => pkg[field] !== undefined,
        )
      ) {
        return true;
      }
      continue;
    }
    if (await exists(path.join(dir, marker))) return true;
  }
  return false;
}

/** True when the directory directly owns a supported project manifest. */
export async function isProjectDir(dir: string): Promise<boolean> {
  const resolved = path.resolve(dir);
  const entries = await readDirSafe(resolved);
  if (!entries) return false;
  return isProjectDirFromEntries(resolved, entries);
}

/** Manifest check from an existing directory listing (avoids 19 stats per dir). */
export async function isProjectDirFromEntries(
  dir: string,
  entries: readonly Dirent[],
): Promise<boolean> {
  const files = new Set(entries.filter((entry) => entry.isFile()).map((entry) => entry.name));
  if (files.has('package.json')) {
    const text = await readIfExists(path.join(dir, 'package.json'));
    const pkg = text ? (tryParseJson(text) as Record<string, unknown> | undefined) : undefined;
    if (pkg && typeof pkg === 'object') {
      if (
        typeof pkg.name === 'string' ||
        ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies', 'workspaces'].some(
          (field) => pkg[field] !== undefined,
        )
      ) {
        return true;
      }
    }
  }
  for (const marker of PROJECT_MARKERS) {
    if (marker === 'package.json' || marker.includes('/')) continue;
    if (files.has(marker)) return true;
  }
  const hasRequirementsDir = entries.some(
    (entry) => entry.isDirectory() && entry.name === 'requirements',
  );
  if (hasRequirementsDir) {
    for (const marker of PROJECT_MARKERS) {
      if (!marker.includes('/')) continue;
      if (await exists(path.join(dir, marker))) return true;
    }
  }
  return false;
}

/**
 * Nearest directory that owns a Python or Node project. A file target starts
 * at its containing directory; a nested `src/` starts there and walks upwards
 * to the package manifest, stopping at the git root.
 */
export async function resolveProjectRoot(
  start: string,
  repoRoot?: string,
): Promise<string> {
  let dir = path.resolve(start);
  try {
    if ((await stat(dir)).isFile()) dir = path.dirname(dir);
  } catch {
    // Let the caller's normal path validation report a missing target.
  }

  const stop = repoRoot ? path.resolve(repoRoot) : dir;
  if (repoRoot) {
    const relative = path.relative(stop, dir);
    if ((relative === '..' || relative.startsWith('../') || relative.startsWith('..\\') || path.isAbsolute(relative))) return dir;
  }

  for (;;) {
    if (await hasProjectMarker(dir)) return dir;
    if (dir === stop) return stop;
    const parent = path.dirname(dir);
    if (parent === dir) return stop;
    dir = parent;
  }
}
