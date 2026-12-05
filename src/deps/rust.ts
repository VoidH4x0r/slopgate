import * as path from 'node:path';
import type { RustDeps } from '../types.ts';
import { readIfExists } from './fs.ts';

/** `Cargo.toml` parsing: the package name, the library name and direct dependencies. */

/** Parse direct dependency names from Cargo.toml (best effort, no TOML library). */
export function parseCargoTomlText(text: string): { crateName?: string; libraryName?: string; dependencies: string[] } {
  let crateName: string | undefined;
  let libraryName: string | undefined;
  const dependencies = new Set<string>();
  let section = '';
  let sectionDependency: string | undefined;
  const addDependency = (name: string): void => {
    const clean = name.replace(/-/g, '_').trim();
    if (clean) dependencies.add(clean);
  };
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) continue;
    // [[bin]] / [[test]] / [[bench]] are target arrays; their `name`/`path`
    // keys are not dependencies.
    if (/^\[\[[^\]]+\]\]$/.test(line)) {
      section = '';
      sectionDependency = undefined;
      continue;
    }
    const sectionMatch = /^\[([^\]]+)\]$/.exec(line);
    if (sectionMatch?.[1]) {
      section = sectionMatch[1].trim();
      const dependencyTable =
        /^(?:workspace\.)?(?:target\..+\.)?(?:dev-dependencies|build-dependencies|dependencies)(?:\.(.+))?$/.exec(
          section,
        );
      sectionDependency = dependencyTable?.[1]?.replace(/^["']|["']$/g, '');
      if (sectionDependency) addDependency(sectionDependency);
      continue;
    }
    if (section === 'package') {
      const name = /^name\s*=\s*["']([^"']+)["']/.exec(line);
      if (name?.[1]) crateName = name[1];
      continue;
    }
    if (section === 'lib') {
      const name = /^name\s*=\s*["']([^"']+)["']/.exec(line);
      if (name?.[1]) libraryName = name[1];
      continue;
    }
    if (sectionDependency) {
      // [dependencies.foo] package = "bar" is an alias for the real crate bar.
      const pkg = /^package\s*=\s*["']([^"']+)["']/.exec(line);
      if (pkg?.[1]) addDependency(pkg[1]);
      continue;
    }
    const dependencySection =
      /^(?:workspace\.)?(?:target\..+\.)?(?:dev-dependencies|build-dependencies|dependencies)$/.test(
        section,
      );
    if (!dependencySection) continue;
    const key = /^(?:"([^"]+)"|'([^']+)'|([A-Za-z0-9_-]+))(?:\.[A-Za-z0-9_-]+)*\s*=/.exec(line);
    const name = key?.[1] ?? key?.[2] ?? key?.[3];
    if (name) addDependency(name);
    // Inline alias: foo = { package = "real-crate", version = "1" }
    const inlinePackage = /\bpackage\s*=\s*["']([^"']+)["']/.exec(line);
    if (inlinePackage?.[1]) addDependency(inlinePackage[1]);
  }
  return {
    ...(crateName ? { crateName } : {}),
    ...(libraryName ? { libraryName } : {}),
    dependencies: [...dependencies],
  };
}

export async function loadRustDeps(root: string): Promise<RustDeps> {
  const manifest = path.join(root, 'Cargo.toml');
  const text = await readIfExists(manifest);
  if (text === undefined) {
    return { dependencies: new Set<string>(), localModules: new Set<string>(), manifests: [] };
  }
  const parsed = parseCargoTomlText(text);
  return {
    ...(parsed.crateName ? { crateName: parsed.crateName } : {}),
    ...(parsed.libraryName ? { libraryName: parsed.libraryName } : {}),
    dependencies: new Set(parsed.dependencies),
    localModules: new Set<string>(),
    manifests: ['Cargo.toml'],
  };
}
