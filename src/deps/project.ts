import * as path from 'node:path';
import type { ProjectDeps } from '../types.ts';
import { loadGoDeps } from './go.ts';
import { loadNodeDeps } from './node.ts';
import { loadPythonDeps } from './python.ts';
import { loadRustDeps } from './rust.ts';

/** Every language loader for one project root, run concurrently. */

export async function loadProjectDeps(root: string): Promise<ProjectDeps> {
  const absRoot = path.resolve(root);
  const [python, node, go, rust] = await Promise.all([
    loadPythonDeps(absRoot),
    loadNodeDeps(absRoot),
    loadGoDeps(absRoot),
    loadRustDeps(absRoot),
  ]);
  return { root: absRoot, python, node, go, rust, ignoredModules: new Set<string>() };
}
