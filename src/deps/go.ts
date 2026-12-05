import * as path from 'node:path';
import type { GoDeps } from '../types.ts';
import { exists, readIfExists } from './fs.ts';

/** `go.mod` / `go.work` parsing, including the workspace modules next to a root. */

/** Parse the parts of go.mod that matter for import resolution. */
export function parseGoModText(text: string): { module?: string; requires: string[] } {
  let module: string | undefined;
  const requires: string[] = [];
  let inRequireBlock = false;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/\/\/.*$/, '').trim();
    if (!line) continue;
    const moduleMatch = /^module\s+(?:"([^"]+)"|(\S+))$/.exec(line);
    if (moduleMatch) {
      module = moduleMatch[1] ?? moduleMatch[2];
      continue;
    }
    if (/^require\s*\($/.test(line)) {
      inRequireBlock = true;
      continue;
    }
    if (inRequireBlock && line === ')') {
      inRequireBlock = false;
      continue;
    }
    const requireMatch = /^require\s+(?:"([^"]+)"|(\S+))(?:\s+\S+)?$/.exec(line);
    if (requireMatch) {
      const value = requireMatch[1] ?? requireMatch[2];
      if (value) requires.push(value);
      continue;
    }
    if (inRequireBlock) {
      const dependency = /^(?:"([^"]+)"|(\S+))(?:\s+\S+)?$/.exec(line);
      const value = dependency?.[1] ?? dependency?.[2];
      if (value && value !== ')') requires.push(value);
    }
  }
  return { ...(module ? { module } : {}), requires };
}

export function parseGoWorkText(text: string): string[] {
  const uses: string[] = [];
  let inUse = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\/\/.*$/, '').trim();
    if (!line) continue;
    if (/^use\s*\($/.test(line)) {
      inUse = true;
      continue;
    }
    const single = /^use\s+(.+)$/.exec(line);
    if (single?.[1]) {
      uses.push(single[1].replace(/^['"]|['"]$/g, ''));
      continue;
    }
    if (inUse && line === ')') {
      inUse = false;
      continue;
    }
    if (inUse) {
      const value = /^(.+?)\s*$/.exec(line)?.[1];
      if (value) uses.push(value.replace(/^['"]|['"]$/g, ''));
    }
  }
  return uses;
}

export async function loadGoDeps(root: string): Promise<GoDeps> {
  const requires = new Set<string>();
  const manifests: string[] = [];
  let module: string | undefined;
  let workspaceDir: string | undefined;
  let dir = root;
  for (let depth = 0; depth < 5; depth += 1) {
    if (await exists(path.join(dir, 'go.work'))) {
      workspaceDir = dir;
      break;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }

  const goMod = path.join(root, 'go.mod');
  const text = await readIfExists(goMod);
  if (text !== undefined) {
    const parsed = parseGoModText(text);
    module = parsed.module;
    for (const required of parsed.requires) requires.add(required);
    manifests.push('go.mod');
  }

  if (workspaceDir) {
    const workText = await readIfExists(path.join(workspaceDir, 'go.work'));
    if (workText !== undefined) {
      manifests.push(path.relative(root, path.join(workspaceDir, 'go.work')).replace(/\\/g, '/') || 'go.work');
      for (const use of parseGoWorkText(workText)) {
        const moduleRoot = path.resolve(workspaceDir, use);
        const moduleText = await readIfExists(path.join(moduleRoot, 'go.mod'));
        if (moduleText === undefined) continue;
        const parsed = parseGoModText(moduleText);
        if (parsed.module) requires.add(parsed.module);
        for (const required of parsed.requires) requires.add(required);
      }
    }
  }

  if (text === undefined && manifests.length === 0) {
    return { requires: new Set<string>(), manifests: [] };
  }
  return {
    ...(module ? { module } : {}),
    requires,
    manifests,
  };
}
