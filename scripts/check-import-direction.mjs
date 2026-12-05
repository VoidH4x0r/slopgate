#!/usr/bin/env node
/**
 * Fail when a source module imports one it must not depend on.
 *
 * The tree already has a layering: `src/types.ts` and `src/ast.ts` are the
 * shared vocabulary, `src/rules/` builds on them, the engine builds on the
 * rules, the reporters format the result, and `src/cli/` (entry `src/cli.ts`) /
 * `src/mcp.ts` sit on top. Nothing enforced that, so a rule could import the CLI
 * and nobody would notice until the cycle made initialization order depend on
 * the entry point.
 *
 * Cycles are reported for the same reason: ESM tolerates them, but they make the
 * order in which modules initialize depend on which file was imported first.
 *
 * The rules are the layering that exists today, not an aspiration: every edge in
 * the current tree passes, so a failure here is always a new edge.
 */
import { readdirSync, readFileSync } from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKIP_DIRS = new Set(['node_modules', 'dist', 'out', '.git', 'fixtures', '项目笔记']);
const SOURCE_FILE = /\.(?:ts|tsx|mts|cts)$/;

const RULES = [
  {
    id: 'vocabulary',
    from: /^src\/(?:types|ast)\.ts$/,
    to: /^src\/(?!types\.ts$|ast\.ts$)/,
    why: 'src/types.ts and src/ast.ts are the shared vocabulary; if they import another module, every rule inherits that dependency and a cycle becomes one edit away',
    fix: 'move the shared shape into src/types.ts, or take it as a parameter',
    example: "import type { RuleContext } from './types.ts';",
  },
  {
    id: 'rules',
    from: /^src\/rules\//,
    to: /^src\/(?:cli(?:\.ts$|\/)|mcp\.ts$|engine\.ts$|projects\.ts$)|^src\/reporters\//,
    why: 'a rule receives everything it needs through RuleContext; importing the engine, the CLI, the MCP server or a reporter makes the leaf depend on its caller',
    fix: 'read the value from ctx, or move the parsing helper into src/deps/',
    example: "import { normalizePythonName } from '../deps/python.ts';",
  },
  {
    id: 'reporters',
    from: /^src\/reporters\//,
    to: /^src\/(?:cli(?:\.ts$|\/)|mcp\.ts$|engine\.ts$)/,
    why: 'a reporter is a pure function of the scan result; importing the entry points or the engine ties the output format to the scan that produced it',
    fix: 'take the data as a reporter parameter instead of importing the engine',
    example: "import type { Finding, ScanResult } from '../types.ts';",
  },
  {
    id: 'source tree',
    from: /^src\//,
    to: /^(?:test|scripts|dist|packages)\//,
    why: 'the published package must not depend on its own tests, build scripts, build output or another package in the repo',
    fix: 'move the shared helper into src/, or inline the value in the test or script',
    example: "import { createConfig } from './config.ts';",
  },
  {
    id: 'extension',
    from: /^packages\/slopgate-vscode\//,
    to: /^src\//,
    why: 'the extension consumes the published package API; reaching into the source tree means it builds against files that are not in the package',
    fix: "import from the package entry ('slopgate') instead of a source file",
    example: "import { scan } from 'slopgate';",
  },
];

/** Every specifier a TypeScript module imports, with the line it appears on. */
function importsOf(source) {
  const imports = [];
  const pattern =
    /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|\bimport\s+)['"]([^'"]+)['"]/g;
  for (const match of source.matchAll(pattern)) {
    const before = source.slice(0, match.index);
    imports.push({ specifier: match[1], line: before.split('\n').length });
  }
  return imports;
}

/**
 * Resolve a relative specifier against the importing file. Returns null for a
 * bare package name (an external dependency is not part of this graph) and for
 * a path that escapes the repository.
 */
function resolveSpecifier(fromFile, specifier) {
  if (!specifier.startsWith('.')) return null;
  const target = path.posix.normalize(path.posix.join(path.posix.dirname(fromFile), specifier));
  if (target.startsWith('..')) return null;
  // TypeScript source imports carry `.js` when the build output is NodeNext;
  // compare against the source file the author actually edits.
  return target.replace(/\.(?:js|jsx|mjs|cjs)$/, (extension) => {
    if (extension === '.mjs') return '.mts';
    if (extension === '.cjs') return '.cts';
    if (extension === '.jsx') return '.tsx';
    return '.ts';
  });
}

/** Depth-first search for one cycle; returns the path of modules in the cycle. */
function findCycle(graph) {
  const state = new Map();
  const stack = [];
  const visit = (file) => {
    state.set(file, 'visiting');
    stack.push(file);
    for (const next of graph.get(file) ?? []) {
      if (!graph.has(next)) continue;
      if (state.get(next) === 'visiting') {
        const start = stack.indexOf(next);
        return [...stack.slice(start), next];
      }
      if (!state.has(next)) {
        const cycle = visit(next);
        if (cycle) return cycle;
      }
    }
    stack.pop();
    state.set(file, 'done');
    return null;
  };
  for (const file of graph.keys()) {
    if (state.has(file)) continue;
    const cycle = visit(file);
    if (cycle) return cycle;
  }
  return null;
}

/**
 * @param {Array<{ file: string, source: string }>} files repository-relative paths, posix separators
 * @returns {{ problems: Array<{ file: string, line: number, text: string, claim: string, why: string, fix: string, example: string }>, verified: { files: number, imports: number, edges: number, rules: number } }}
 */
export function findViolations(files) {
  const problems = [];
  const graph = new Map();
  const sources = new Map(files.map((entry) => [entry.file, entry.source]));
  let edges = 0;

  for (const { file, source } of files) {
    const outgoing = graph.get(file) ?? new Set();
    graph.set(file, outgoing);
    for (const { specifier, line } of importsOf(source)) {
      const target = resolveSpecifier(file, specifier);
      if (!target) continue;
      edges += 1;
      if (sources.has(target)) outgoing.add(target);
      for (const rule of RULES) {
        if (!rule.from.test(file) || !rule.to.test(target)) continue;
        problems.push({
          file,
          line,
          text: source.split('\n')[line - 1]?.trim() ?? '',
          claim: `${rule.id}: imports ${target}`,
          why: rule.why,
          fix: rule.fix,
          example: rule.example,
        });
      }
    }
  }

  const cycle = findCycle(graph);
  if (cycle) {
    problems.push({
      file: cycle[0],
      line: 0,
      text: '',
      claim: `import cycle: ${cycle.join(' -> ')}`,
      why: 'the order in which these modules initialize depends on which entry point imported them first',
      fix: 'move the shared piece into src/types.ts, or drop one direction of the cycle',
      example: 'src/types.ts has no imports of its own, which is why it can be imported from anywhere',
    });
  }

  return { problems, verified: { files: files.length, imports: edges, rules: RULES.length } };
}

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) walk(path.join(dir, entry.name), out);
      continue;
    }
    if (SOURCE_FILE.test(entry.name)) out.push(path.join(dir, entry.name));
  }
  return out;
}

function readSources() {
  const roots = [path.join(ROOT, 'src'), path.join(ROOT, 'packages')];
  const files = [];
  for (const dir of roots) {
    for (const file of walk(dir)) {
      files.push({
        file: path.relative(ROOT, file).replaceAll('\\', '/'),
        source: readFileSync(file, 'utf8'),
      });
    }
  }
  return files;
}

function main() {
  const files = readSources();
  if (files.length === 0) throw new Error('found no TypeScript sources to check');
  const { problems, verified } = findViolations(files);

  if (problems.length > 0) {
    console.error(`check-import-direction: ${problems.length} forbidden import(s)`);
    for (const problem of problems) {
      const where = problem.line ? `${problem.file}:${problem.line}` : problem.file;
      console.error(`  ${where}: ${problem.claim}`);
      console.error(`      where: ${problem.text ? `"${problem.text.slice(0, 140)}"` : '(no line)'}`);
      console.error(`      why:   ${problem.why}`);
      console.error(`      fix:   ${problem.fix}`);
      console.error(`      like:  ${problem.example}`);
    }
    process.exitCode = 1;
    return;
  }

  console.log(
    `check-import-direction: ${verified.files} files, ${verified.imports} relative imports, ` +
      `${verified.rules} direction rule(s) hold, no cycles`,
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(`check-import-direction: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 2;
  }
}
