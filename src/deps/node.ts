import { stat } from 'node:fs/promises';
import * as path from 'node:path';
import type { NodeDeps } from '../types.ts';
import { exists, readDirSafe, readIfExists, tryParseJson } from './fs.ts';

/**
 * Node dependency sources: `package.json` fields, declared workspaces,
 * `node_modules`, Node lockfiles and TypeScript path aliases (JSONC, with
 * `extends` inheritance).
 */

function stripJsonComments(text: string): string {
  let out = '';
  let inString = false;
  let inLine = false;
  let inBlock = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    const next = text[i + 1];
    if (inLine) {
      if (ch === '\n') {
        inLine = false;
        out += ch;
      }
      continue;
    }
    if (inBlock) {
      if (ch === '*' && next === '/') {
        inBlock = false;
        i += 1;
      }
      continue;
    }
    if (inString) {
      out += ch;
      if (ch === '\\') {
        out += next ?? '';
        i += 1;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }
    if (ch === '/' && next === '/') {
      inLine = true;
      i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlock = true;
      i += 1;
      continue;
    }
    out += ch;
  }
  return out;
}

function stripJsonTrailingCommas(text: string): string {
  let out = '';
  let quote: string | undefined;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i] ?? '';
    if (quote) {
      out += ch;
      if (ch === '\\') {
        out += text[i + 1] ?? '';
        i += 1;
      } else if (ch === quote) {
        quote = undefined;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      out += ch;
      continue;
    }
    if (ch === ',') {
      let next = i + 1;
      while (next < text.length && /\s/.test(text[next] ?? '')) next += 1;
      if (text[next] === ']' || text[next] === '}') continue;
    }
    out += ch;
  }
  return out;
}

function parseJsonc(text: string): unknown {
  return tryParseJson(stripJsonTrailingCommas(stripJsonComments(text)));
}

const TSCONFIG_NAMES = [
  'tsconfig.json',
  'tsconfig.app.json',
  'tsconfig.base.json',
  'tsconfig.node.json',
  'jsconfig.json',
];

interface TsCompilerOptions {
  paths?: Record<string, unknown>;
  baseUrl?: string;
}

async function readTsconfig(
  file: string,
  seen: Set<string>,
): Promise<{ paths: Record<string, unknown>; baseUrl?: string; baseDir: string }> {
  const abs = path.resolve(file);
  if (seen.has(abs)) return { paths: {}, baseDir: path.dirname(abs) };
  seen.add(abs);
  const text = await readIfExists(abs);
  if (text === undefined) return { paths: {}, baseDir: path.dirname(abs) };
  const parsed = parseJsonc(text) as
    | {
        compilerOptions?: TsCompilerOptions;
        extends?: string | string[];
        references?: Array<{ path?: string }>;
      }
    | undefined;
  if (!parsed) return { paths: {}, baseDir: path.dirname(abs) };

  const dir = path.dirname(abs);
  let paths: Record<string, unknown> = {};
  let baseUrl: string | undefined;
  const merge = (inherited: { paths: Record<string, unknown>; baseUrl?: string; baseDir: string }): void => {
    paths = { ...paths, ...inherited.paths };
    if (inherited.baseUrl) baseUrl = inherited.baseUrl;
  };

  const extendsList = Array.isArray(parsed.extends)
    ? parsed.extends.filter((extension): extension is string => typeof extension === 'string')
    : typeof parsed.extends === 'string'
      ? [parsed.extends]
      : [];
  for (const extension of extendsList) {
    if (!extension.startsWith('.')) continue; // package-based extends is out of scope
    let inheritedPath = path.resolve(dir, extension);
    try {
      if ((await stat(inheritedPath)).isDirectory()) inheritedPath = path.join(inheritedPath, 'tsconfig.json');
      else if (!inheritedPath.endsWith('.json')) inheritedPath += '.json';
    } catch {
      inheritedPath += '.json';
    }
    merge(await readTsconfig(inheritedPath, seen));
  }

  const own = parsed.compilerOptions ?? {};
  if (own.paths && typeof own.paths === 'object' && !Array.isArray(own.paths)) {
    // TypeScript replaces the inherited paths table when the child declares
    // its own compilerOptions.paths; it does not merge the two tables.
    paths = own.paths as Record<string, unknown>;
  }
  if (typeof own.baseUrl === 'string') baseUrl = path.resolve(dir, own.baseUrl);
  else if (baseUrl && !path.isAbsolute(baseUrl)) baseUrl = path.resolve(dir, baseUrl);

  return { paths, baseDir: dir, ...(baseUrl ? { baseUrl } : {}) };
}

async function localWildcardPaths(base: string): Promise<string[]> {
  const out: string[] = [];
  const walk = async (dir: string, prefix: string, depth: number): Promise<void> => {
    if (depth > 8 || out.length >= 2000) return;
    const entries = await readDirSafe(dir);
    for (const entry of entries ?? []) {
      if (entry.name.startsWith('.')) continue;
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        await walk(path.join(dir, entry.name), relative, depth + 1);
      } else if (entry.isFile()) {
        const stem = relative.replace(/\.(?:[cm]?[jt]sx?)$/, '');
        if (stem !== relative) {
          // `index.ts` denotes the directory import; every other file is an
          // exact module path, never a prefix for arbitrary children.
          out.push(stem.endsWith('/index') ? stem.slice(0, -'/index'.length) : stem);
        }
      }
      if (out.length >= 2000) return;
    }
  };
  await walk(base, '', 0);
  return out;
}

async function loadTsconfigAliases(root: string): Promise<string[]> {
  const aliases = new Set<string>();
  const seen = new Set<string>();
  for (const name of TSCONFIG_NAMES) {
    const file = path.join(root, name);
    const config = await readTsconfig(file, seen);
    for (const key of Object.keys(config.paths)) {
      if (key === '*') {
        const wildcardTargets = config.paths['*'];
        const targets = Array.isArray(wildcardTargets)
          ? wildcardTargets.filter((target): target is string => typeof target === 'string')
          : [];
        for (const target of targets) {
          if (!target.endsWith('/*')) continue;
          const base = path.resolve(config.baseUrl ?? config.baseDir, target.slice(0, -2));
          for (const local of await localWildcardPaths(base)) {
            if (local) aliases.add(`=${local}`);
          }
        }
        continue;
      }
      if (key.endsWith('*')) {
        const targets = Array.isArray(config.paths[key])
          ? (config.paths[key] as unknown[]).filter(
              (target): target is string => typeof target === 'string',
            )
          : [];
        for (const target of targets) {
          if (!target.endsWith('/*')) continue;
          const base = path.resolve(config.baseUrl ?? config.baseDir, target.slice(0, -2));
          for (const local of await localWildcardPaths(base)) {
            if (local) aliases.add(`=${key.slice(0, -1)}${local}`);
          }
        }
      } else {
        // Exact paths key: TypeScript does not treat it as a prefix.
        aliases.add(`=${key}`);
      }
    }
    // With only `baseUrl`, TypeScript resolves bare imports under that
    // directory (`components/button` -> `src/components/button`). The first
    // path segment is the alias prefix this checker can match.
    if (config.baseUrl) {
      for (const local of await localWildcardPaths(config.baseUrl)) {
        if (local) aliases.add(`=${local}`);
      }
    }
  }
  return [...aliases];
}

async function loadInstalledPackages(root: string): Promise<Set<string>> {
  const installed = new Set<string>();
  const modulesDir = path.join(root, 'node_modules');
  const entries = await readDirSafe(modulesDir);
  if (!entries) return installed;
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    if (entry.name.startsWith('@')) {
      if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
      const scoped = await readDirSafe(path.join(modulesDir, entry.name));
      if (!scoped) continue;
      for (const child of scoped) {
        if (child.isDirectory() || child.isSymbolicLink()) installed.add(`${entry.name}/${child.name}`);
      }
      continue;
    }
    // pnpm and npm link expose packages as symlinks; they are still installed.
    if (entry.isDirectory() || entry.isSymbolicLink()) installed.add(entry.name);
  }
  return installed;
}

async function loadWorkspaceNames(root: string): Promise<{ names: Set<string>; dependencies: Set<string> }> {
  const names = new Set<string>();
  const dependencies = new Set<string>();
  const visited = new Set<string>();

  async function scan(dir: string, depth: number): Promise<void> {
    if (depth > 3 || visited.has(dir)) return;
    visited.add(dir);
    const pkgPath = path.join(dir, 'package.json');
    const text = await readIfExists(pkgPath);
    const parsed = text ? (tryParseJson(text) as Record<string, unknown> | undefined) : undefined;
    if (parsed) {
      if (typeof parsed.name === 'string' && parsed.name.length > 0) names.add(parsed.name);
      for (const field of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
        const deps = parsed[field];
        if (deps && typeof deps === 'object') {
          for (const name of Object.keys(deps as Record<string, unknown>)) dependencies.add(name);
        }
      }
    }
    const entries = await readDirSafe(dir);
    if (!entries) return;
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
      await scan(path.join(dir, entry.name), depth + 1);
    }
  }

  await scan(root, 0);
  return { names, dependencies };
}

const NODE_LOCKFILES = ['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock'];

/** Package names pinned by a Node lockfile, used when node_modules is absent. */
export function nodeLockNames(fileName: string, text: string): string[] {
  const base = path.basename(fileName).toLowerCase();
  const names = new Set<string>();
  if (base === 'package-lock.json') {
    const parsed = tryParseJson(text) as { packages?: Record<string, unknown> } | undefined;
    for (const key of Object.keys(parsed?.packages ?? {})) {
      const match = /(?:^|\/)node_modules\/(.+)$/.exec(key);
      if (match?.[1]) names.add(match[1]);
    }
    return [...names];
  }
  if (base === 'pnpm-lock.yaml') {
    for (const match of text.matchAll(/^\s{2}'?((?:@[^/'\s]+\/)?[^@'\s:]+)@[^':]+'?:\s*$/gm)) {
      if (match[1]) names.add(match[1]);
    }
    return [...names];
  }
  if (base === 'yarn.lock') {
    for (const match of text.matchAll(/^"?'?((?:@[^/"]+\/)?[^@",\s]+)@[^":]*"?:/gm)) {
      if (match[1]) names.add(match[1]);
    }
  }
  return [...names];
}

export async function loadNodeDeps(root: string): Promise<NodeDeps> {
  const declared = new Set<string>();
  const pkgPath = path.join(root, 'package.json');
  const hasPackageJson = await exists(pkgPath);
  const text = await readIfExists(pkgPath);
  const pkg = text ? (tryParseJson(text) as Record<string, unknown> | undefined) : undefined;

  if (pkg) {
    for (const field of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
      const deps = pkg[field];
      if (deps && typeof deps === 'object') {
        for (const name of Object.keys(deps as Record<string, unknown>)) declared.add(name);
      }
    }
  }

  const [aliases, installed, workspaceInfo] = await Promise.all([
    loadTsconfigAliases(root),
    loadInstalledPackages(root),
    loadWorkspaceNames(root),
  ]);

  for (const dependency of workspaceInfo.dependencies) declared.add(dependency);

  for (const lockName of NODE_LOCKFILES) {
    const lockText = await readIfExists(path.join(root, lockName));
    if (lockText === undefined) continue;
    for (const name of nodeLockNames(lockName, lockText)) installed.add(name);
  }

  return {
    declared,
    workspaces: workspaceInfo.names,
    aliases,
    hasPackageJson,
    installed,
  };
}
