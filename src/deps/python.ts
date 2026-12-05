import * as path from 'node:path';
import type { PythonDeps } from '../types.ts';
import { readDirSafe, readIfExists, tryParseJson } from './fs.ts';
import { PYTHON_MANIFESTS } from './paths.ts';

/**
 * Python dependencies: PEP 503 names, pyproject/requirements fragments and
 * lockfiles, parsed best-effort without a TOML library.
 */

/** PEP 503 normalization: lowercase, runs of `[-_.]` collapse to `-`. */
export function normalizePythonName(name: string): string {
  return name.trim().toLowerCase().replace(/[-_.]+/g, '-');
}

/** `requests[socks]>=2.0 ; python_version > "3.6"` -> `requests` */
export function requirementName(spec: string): string | undefined {  const trimmed = spec.trim().replace(/^['"]|['"]$/g, '').trim();
  if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('-')) return undefined;
  const direct = /^([A-Za-z0-9][A-Za-z0-9._-]*)(?:\[[^\]]*\])?\s*@\s*[A-Za-z][A-Za-z0-9+.-]*:\/\//.exec(trimmed);
  if (direct?.[1]) return normalizePythonName(direct[1]);
  if (trimmed.includes('://')) return undefined;
  const match = /^([A-Za-z0-9][A-Za-z0-9._-]*)/.exec(trimmed);
  return match?.[1] ? normalizePythonName(match[1]) : undefined;
}

function stripTomlComments(line: string): string {
  let quote: string | undefined;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quote) {
      if (ch === quote && line[i - 1] !== '\\') quote = undefined;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '#') {
      return line.slice(0, i);
    }
  }
  return line;
}

function quotedStrings(text: string): string[] {
  const out: string[] = [];
  const re = /"([^"\\]*(?:\\.[^"\\]*)*)"|'([^'\\]*(?:\\.[^'\\]*)*)'/g;
  let match;
  while ((match = re.exec(text)) !== null) {
    const value = match[1] ?? match[2];
    if (value) out.push(value);
  }
  return out;
}

/** Split an array body on commas outside quotes and inline tables. */
function splitTopLevel(value: string): string[] {
  const parts: string[] = [];
  let quote: string | undefined;
  let depth = 0;
  let start = 0;
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i];
    if (quote) {
      if (ch === quote && value[i - 1] !== '\\') quote = undefined;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
    } else if (ch === ',' && depth === 0) {
      parts.push(value.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(value.slice(start));
  return parts;
}

/** True when the (possibly multi-line) array body contains its closing `]`. */
function closesArray(value: string): boolean {
  let quote: string | undefined;
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i];
    if (quote) {
      if (ch === quote && value[i - 1] !== '\\') quote = undefined;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === ']') {
      return true;
    }
  }
  return false;
}

interface ArrayEntries {
  requirements: string[];
  includes: string[];
}

/**
 * PEP 621 / PEP 735 arrays contain requirement strings and
 * `{ include-group = "name" }` tables. Taking the first quoted token of each
 * entry avoids treating environment markers as package names.
 */
function arrayEntries(body: string): ArrayEntries {
  const requirements: string[] = [];
  const includes: string[] = [];
  for (const entry of splitTopLevel(body)) {
    const trimmed = entry.trim();
    if (trimmed.length === 0) continue;
    const include = /include-group\s*=\s*["']([^"']+)["']/.exec(trimmed);
    if (include?.[1]) {
      includes.push(include[1]);
      continue;
    }
    const first = /^"([^"\\]*(?:\\.[^"\\]*)*)"|^'([^'\\]*(?:\\.[^'\\]*)*)'/.exec(trimmed);
    const value = first?.[1] ?? first?.[2];
    if (!value) continue;
    const name = requirementName(value);
    if (name) requirements.push(name);
  }
  return { requirements, includes };
}

const POETRY_GROUP = /^tool\.poetry\.group\.([^.]+)\.dependencies$/;

/** Key of a simple `key = value` / `key = [` line, including quoted keys. */
function tomlKey(line: string): string | undefined {
  const match = /^\s*(?:"([^"]+)"|'([^']+)'|([A-Za-z0-9_.-]+))\s*=/.exec(line);
  return match?.[1] ?? match?.[2] ?? match?.[3];
}

function isPyprojectArraySection(section: string, key: string): boolean {
  if (section === 'project') return key === 'dependencies';
  if (section === 'project.optional-dependencies') return true;
  if (section === 'dependency-groups') return true;
  if (section === 'tool.uv') return key === 'dev-dependencies';
  if (section === 'build-system') return key === 'requires';
  return false;
}

/** Best-effort parse of the Python dependency declarations we can see. */
export function parsePythonManifestText(fileName: string, text: string): string[] {
  const names: string[] = [];
  const base = path.basename(fileName).toLowerCase();
  const normalizedPath = fileName.replace(/\\/g, '/').toLowerCase();
  const requirementsStem =
    base.endsWith('.txt') || base.endsWith('.in') ? base.slice(0, base.lastIndexOf('.')) : '';
  const requirementsFile =
    (base.startsWith('requirements') ||
      requirementsStem.endsWith('-requirements') ||
      requirementsStem.includes('-requirements-') ||
      normalizedPath.startsWith('requirements/') ||
      normalizedPath.includes('/requirements/')) &&
    (base.endsWith('.txt') || base.endsWith('.in'));

  if (requirementsFile) {
    for (const rawLine of text.split(/\r?\n/)) {
      const line = rawLine.replace(/\s+#.*$/, '');
      const name = requirementName(line);
      if (name) names.push(name);
    }
    return names;
  }

  if (base === 'environment.yml' || base === 'environment.yaml') {
    let inDependencies = false;
    for (const rawLine of text.split(/\r?\n/)) {
      if (/^\s*dependencies\s*:/.test(rawLine)) {
        inDependencies = true;
        continue;
      }
      if (inDependencies && /^\S/.test(rawLine)) inDependencies = false;
      if (!inDependencies) continue;
      const item = /^\s*-\s+([A-Za-z0-9][A-Za-z0-9._-]*)/.exec(rawLine);
      if (!item?.[1] || item[1] === 'pip' || item[1] === 'python') continue;
      names.push(normalizePythonName(item[1]));
    }
    return names;
  }

  if (base === 'pyproject.toml') {
    const collected: string[] = [];
    const groups = new Map<string, ArrayEntries>();
    let section = '';
    let pending: { section: string; key: string; buffer: string } | undefined;

    const collect = (targetSection: string, key: string, body: string): void => {
      const entries = arrayEntries(body);
      if (targetSection === 'dependency-groups') {
        const group = groups.get(key) ?? { requirements: [], includes: [] };
        group.requirements.push(...entries.requirements);
        group.includes.push(...entries.includes);
        groups.set(key, group);
      } else {
        collected.push(...entries.requirements);
      }
    };

    for (const rawLine of text.split(/\r?\n/)) {
      const line = stripTomlComments(rawLine);
      if (pending) {
        pending.buffer += '\n' + line;
        if (closesArray(line)) {
          collect(pending.section, pending.key, pending.buffer);
          pending = undefined;
        }
        continue;
      }
      const sectionMatch = /^\s*\[([^\]]+)\]\s*$/.exec(line);
      if (sectionMatch?.[1]) {
        section = sectionMatch[1].trim();
        continue;
      }
      const arrayStart = /^\s*(?:"([^"]+)"|'([^']+)'|([A-Za-z0-9_.-]+))\s*=\s*\[(.*)$/.exec(line);
      if (arrayStart) {
        const key = arrayStart[1] ?? arrayStart[2] ?? arrayStart[3] ?? '';
        const rest = arrayStart[4] ?? '';
        if (isPyprojectArraySection(section, key)) {
          if (closesArray(rest)) collect(section, key, rest);
          else pending = { section, key, buffer: rest };
        }
        continue;
      }
      const poetrySubtable =
        /^tool\.poetry\.(?:dependencies|dev-dependencies|group\.[^.]+\.dependencies)\.([^.]+)$/.exec(
          section,
        );
      if (poetrySubtable?.[1]) {
        if (poetrySubtable[1].toLowerCase() !== 'python') {
          collected.push(normalizePythonName(poetrySubtable[1]));
        }
        continue;
      }
      if (
        section === 'tool.poetry.dependencies' ||
        section === 'tool.poetry.dev-dependencies' ||
        POETRY_GROUP.test(section)
      ) {
        const key = tomlKey(line);
        if (key && key.toLowerCase() !== 'python') collected.push(normalizePythonName(key));
      }
    }

    // Resolve PEP 735 include-group references (with cycle protection).
    const resolved = new Set<string>();
    const resolveGroup = (name: string, seen: Set<string>): void => {
      if (seen.has(name)) return;
      seen.add(name);
      const group = groups.get(name);
      if (!group) return;
      for (const requirement of group.requirements) resolved.add(requirement);
      for (const include of group.includes) resolveGroup(include, seen);
    };
    for (const name of groups.keys()) resolveGroup(name, new Set());
    collected.push(...resolved);

    return [...new Set(collected)];
  }

  if (base === 'setup.py') {
    const blocks = [...text.matchAll(/install_requires\s*=\s*\[([\s\S]*?)\](?=\s*[,)])/g)];
    for (const block of blocks) {
      for (const value of quotedStrings(block[1] ?? '')) {
        const name = requirementName(value);
        if (name) names.push(name);
      }
    }
    const extras = [...text.matchAll(/extras_require\s*=\s*\{([\s\S]*?)\}\s*[,)]/g)];
    for (const block of extras) {
      for (const value of quotedStrings(block[1] ?? '')) {
        const name = requirementName(value);
        if (name) names.push(name);
      }
    }
    return names;
  }

  if (base === 'setup.cfg') {
    const sectionMatch = /\[options\]([\s\S]*?)(?=\n\[|$)/.exec(text);
    if (sectionMatch?.[1]) {
      const requires = /install_requires\s*=\s*([\s\S]*?)(?=\n\S|$)/.exec(sectionMatch[1]);
      if (requires?.[1]) {
        for (const rawLine of requires[1].split(/\r?\n/)) {
          const name = requirementName(rawLine);
          if (name) names.push(name);
        }
      }
    }
    return names;
  }

  if (base === 'pipfile') {
    const sectionMatch = /\[packages\]([\s\S]*?)(?=\n\[|$)/.exec(text);
    if (sectionMatch?.[1]) {
      for (const rawLine of sectionMatch[1].split(/\r?\n/)) {
        const kv = /^\s*([A-Za-z0-9][A-Za-z0-9._-]*)\s*=/.exec(rawLine);
        if (kv?.[1]) names.push(normalizePythonName(kv[1]));
      }
    }
    return names;
  }

  return names;
}

function requirementsIncludes(text: string): string[] {
  const includes: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\s+#.*$/, '').trim();
    const match = /^(?:-r|--requirement)\s+(.+)$/.exec(line);
    if (match?.[1]) includes.push(match[1].trim().replace(/^['"]|['"]$/g, ''));
  }
  return includes;
}

const PYTHON_LOCKFILES = ['uv.lock', 'poetry.lock', 'pdm.lock', 'Pipfile.lock'];

/**
 * Distribution names pinned by a Python lockfile. A package can be installed
 * transitively (or through an extra) without a direct manifest entry; treating
 * those as unknown produces phantom-import noise on real repositories.
 */
export function pythonLockNames(fileName: string, text: string): string[] {
  const base = path.basename(fileName).toLowerCase();
  const names: string[] = [];
  if (base === 'pipfile.lock') {
    const parsed = tryParseJson(text) as Record<string, unknown> | undefined;
    for (const section of ['default', 'develop']) {
      const value = parsed?.[section];
      if (value && typeof value === 'object') {
        for (const name of Object.keys(value as Record<string, unknown>)) names.push(normalizePythonName(name));
      }
    }
    return names;
  }
  // uv.lock, poetry.lock and pdm.lock all use `[[package]]` blocks with a name.
  for (const block of text.split(/^\s*\[\[package\]\]\s*$/m).slice(1)) {
    const name = /^\s*name\s*=\s*"([^"]+)"/m.exec(block)?.[1] ?? /^\s*name\s*=\s*'([^']+)'/m.exec(block)?.[1];
    if (name) names.push(normalizePythonName(name));
  }
  return names;
}

export async function loadPythonDeps(root: string): Promise<PythonDeps> {
  const declared = new Set<string>();
  const manifests: string[] = [];
  const manifestsSeen = new Set<string>();
  const candidates = new Set(PYTHON_MANIFESTS);
  const requirementsDir = path.join(root, 'requirements');
  const requirementEntries = await readDirSafe(requirementsDir);
  if (requirementEntries) {
    for (const entry of requirementEntries) {
      if (
        entry.isFile() &&
        (entry.name.endsWith('.txt') || entry.name.endsWith('.in'))
      ) {
        candidates.add(`requirements/${entry.name}`);
      }
    }
  }
  const rootEntries = await readDirSafe(root);
  if (rootEntries) {
    for (const entry of rootEntries) {
      if (
        entry.isFile() &&
        /^(?:requirements.*|(?:dev|test|prod)-requirements)\.(?:txt|in)$/i.test(entry.name)
      ) {
        candidates.add(entry.name);
      }
    }
  }

  const readRequirementsFile = async (rel: string, stack: Set<string>): Promise<void> => {
    const normalized = rel.replace(/\\/g, '/');
    if (manifestsSeen.has(normalized)) return;
    const abs = path.resolve(root, normalized);
    const relative = path.relative(root, abs);
    if ((relative === '..' || relative.startsWith('../') || relative.startsWith('..\\') || path.isAbsolute(relative))) return;
    const text = await readIfExists(abs);
    if (text === undefined) return;
    manifestsSeen.add(normalized);
    manifests.push(normalized);
    for (const name of parsePythonManifestText(normalized, text)) declared.add(name);
    if (stack.has(abs)) return;
    stack.add(abs);
    for (const include of requirementsIncludes(text)) {
      const child = path.resolve(path.dirname(abs), include);
      const childRel = path.relative(root, child).replace(/\\/g, '/');
      if (
        !(childRel === '..' || childRel.startsWith('../') || childRel.startsWith('..\\')) &&
        !path.isAbsolute(childRel)
      ) {
        await readRequirementsFile(childRel, stack);
      }
    }
    stack.delete(abs);
  };

  for (const rel of candidates) {
    if (rel.includes('/') || /^(?:requirements.*|(?:dev|test|prod)-requirements)\.(?:txt|in)$/i.test(rel)) {
      await readRequirementsFile(rel, new Set());
      continue;
    }
    const abs = path.join(root, rel);
    const text = await readIfExists(abs);
    if (text === undefined) continue;
    manifests.push(rel.replace(/\\/g, '/'));
    for (const name of parsePythonManifestText(rel, text)) declared.add(name);
  }
  const installed = new Set<string>();
  for (const lockName of PYTHON_LOCKFILES) {
    const text = await readIfExists(path.join(root, lockName));
    if (text === undefined) continue;
    for (const name of pythonLockNames(lockName, text)) installed.add(name);
  }
  return { declared, manifests, installed, localModules: new Set<string>() };
}
