import assert from 'node:assert/strict';
import test from 'node:test';

const { findViolations } = await import(
  new URL('../scripts/check-import-direction.mjs', import.meta.url).href
);

function check(files: Array<{ file: string; source: string }>) {
  return findViolations(files);
}

test('import direction: the layering of a clean tree passes', () => {
  const { problems, verified } = check([
    { file: 'src/ast.ts', source: "import type { Node } from 'web-tree-sitter';" },
    { file: 'src/types.ts', source: "import type { Node } from './ast.ts';" },
    { file: 'src/rules/helpers.ts', source: "import type { RuleContext } from '../types.ts';" },
    { file: 'src/rules/index.ts', source: "import { phantomImport } from './helpers.ts';" },
    { file: 'src/engine.ts', source: "import { ALL_RULES } from './rules/index.ts';" },
    { file: 'src/cli.ts', source: "import { scan } from './engine.ts';" },
  ]);
  assert.deepEqual(problems, []);
  assert.equal(verified.files, 6);
  assert.equal(verified.rules, 5);
});

test('import direction: a rule may not import the CLI', () => {
  const { problems } = check([
    { file: 'src/cli.ts', source: "export const run = () => 1;\n" },
    { file: 'src/rules/phantom.ts', source: "import { run } from '../cli.ts';\n" },
  ]);
  assert.equal(problems.length, 1);
  assert.equal(problems[0].file, 'src/rules/phantom.ts');
  assert.equal(problems[0].line, 1);
  assert.match(problems[0].claim, /^rules: imports src\/cli\.ts$/);
  assert.match(problems[0].why, /RuleContext/);
});

test('import direction: the split CLI modules are still the CLI', () => {
  const { problems } = check([
    { file: 'src/cli/scan.ts', source: 'export const run = () => 1;\n' },
    { file: 'src/rules/phantom.ts', source: "import { run } from '../cli/scan.ts';\n" },
    { file: 'src/reporters/json.ts', source: "import { run } from '../cli/scan.ts';\n" },
  ]);
  assert.equal(problems.length, 2);
  assert.match(problems[0].claim, /^rules: imports src\/cli\/scan\.ts$/);
  assert.match(problems[1].claim, /^reporters: imports src\/cli\/scan\.ts$/);
});

test('import direction: a rule may import the manifest parser', () => {
  const { problems } = check([
    { file: 'src/deps.ts', source: 'export const declared = new Set<string>();\n' },
    { file: 'src/rules/python.ts', source: "import { declared } from '../deps.ts';\n" },
  ]);
  assert.deepEqual(problems, []);
});

test('import direction: the vocabulary may not import the engine', () => {
  const { problems } = check([
    { file: 'src/engine.ts', source: 'export const scan = () => 1;\n' },
    { file: 'src/types.ts', source: "import { scan } from './engine.ts';\n" },
  ]);
  assert.equal(problems.length, 1);
  assert.match(problems[0].claim, /^vocabulary: imports src\/engine\.ts$/);
});

test('import direction: a reporter may not import the engine', () => {
  const { problems } = check([
    { file: 'src/engine.ts', source: 'export const scan = () => 1;\n' },
    { file: 'src/reporters/json.ts', source: "import { scan } from '../engine.ts';\n" },
  ]);
  assert.equal(problems.length, 1);
  assert.match(problems[0].claim, /^reporters: imports src\/engine\.ts$/);
});

test('import direction: the source tree may not import tests or scripts', () => {
  const { problems } = check([
    { file: 'test/helper.ts', source: 'export const helper = 1;\n' },
    { file: 'src/cli.ts', source: "import { helper } from '../test/helper.ts';\n" },
  ]);
  assert.equal(problems.length, 1);
  assert.match(problems[0].claim, /^source tree: imports test\/helper\.ts$/);
});

test('import direction: the extension may not reach into src', () => {
  const { problems } = check([
    { file: 'src/index.ts', source: 'export const version = "1.0.4";\n' },
    {
      file: 'packages/slopgate-vscode/src/extension.ts',
      source: "import { version } from '../../../src/index.ts';\n",
    },
  ]);
  assert.equal(problems.length, 1);
  assert.match(problems[0].claim, /^extension: imports src\/index\.ts$/);
});

test('import direction: a .js specifier is resolved to the TypeScript source', () => {
  const { problems } = check([
    { file: 'src/cli.ts', source: 'export const run = () => 1;\n' },
    { file: 'src/rules/phantom.ts', source: "import { run } from '../cli.js';\n" },
  ]);
  assert.equal(problems.length, 1);
  assert.match(problems[0].claim, /imports src\/cli\.ts$/);
});

test('import direction: dynamic import and require are checked too', () => {
  const dynamic = check([
    { file: 'src/cli.ts', source: 'export const run = () => 1;\n' },
    { file: 'src/rules/phantom.ts', source: "const cli = await import('../cli.ts');\n" },
  ]);
  assert.equal(dynamic.problems.length, 1);

  const required = check([
    { file: 'src/cli.ts', source: 'export const run = () => 1;\n' },
    { file: 'src/rules/phantom.ts', source: "const cli = require('../cli.ts');\n" },
  ]);
  assert.equal(required.problems.length, 1);
});

test('import direction: bare package names are not part of the graph', () => {
  const { problems, verified } = check([
    { file: 'src/ast.ts', source: "import type { Node } from 'web-tree-sitter';\n" },
    { file: 'src/cli.ts', source: "import chalk from 'chalk';\n" },
  ]);
  assert.deepEqual(problems, []);
  assert.equal(verified.imports, 0);
});

test('import direction: a cycle is reported with its path', () => {
  const { problems } = check([
    { file: 'src/a.ts', source: "import { b } from './b.ts';\n" },
    { file: 'src/b.ts', source: "import { a } from './a.ts';\n" },
  ]);
  assert.equal(problems.length, 1);
  assert.match(problems[0].claim, /^import cycle: src\/a\.ts -> src\/b\.ts -> src\/a\.ts$/);
  assert.equal(problems[0].file, 'src/a.ts');
});
