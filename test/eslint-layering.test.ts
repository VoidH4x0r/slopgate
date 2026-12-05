import assert from 'node:assert/strict';
import test from 'node:test';

const config = (
  await import(new URL('../eslint.config.mjs', import.meta.url).href)
).default as Array<{
  files?: string[];
  rules?: Record<string, unknown>;
}>;

type Patterns = Array<{ group?: string[]; regex?: string; message?: string }>;

const layering = config.filter((entry) => entry.rules?.['no-restricted-imports'] !== undefined);

function patternsOf(zone: string): Patterns {
  const entry = layering.find((candidate) => candidate.files?.includes(zone));
  assert.ok(entry, `no no-restricted-imports block for ${zone}`);
  const [severity, options] = entry.rules?.['no-restricted-imports'] as [
    string,
    { patterns: Patterns },
  ];
  assert.equal(severity, 'error');
  return options.patterns;
}

test('eslint: every dependency zone has an error-level rule with an explanation', () => {
  const zones = [
    'src/**/*.ts',
    'src/rules/**/*.ts',
    'src/reporters/**/*.ts',
    'src/types.ts',
    'packages/slopgate-vscode/**/*.{ts,mts}',
  ];
  assert.equal(layering.length, zones.length);
  for (const zone of zones) {
    const patterns = patternsOf(zone);
    assert.ok(patterns.length > 0, zone);
    for (const pattern of patterns) {
      assert.ok(pattern.message && pattern.message.length > 20, `${zone} needs a message`);
      assert.ok(pattern.group ?? pattern.regex, `${zone} needs a group or a regex`);
    }
  }
});

test('eslint: the rules and reporters blocks name the modules check:imports forbids', () => {
  const rules = patternsOf('src/rules/**/*.ts').flatMap((pattern) => pattern.group ?? []);
  for (const forbidden of ['**/cli.ts', '**/cli/**', '**/mcp.ts', '**/engine.ts', '**/projects.ts', '**/reporters/**']) {
    assert.ok(rules.includes(forbidden), `rules must not import ${forbidden}`);
  }
  const reporters = patternsOf('src/reporters/**/*.ts').flatMap((pattern) => pattern.group ?? []);
  for (const forbidden of ['**/cli.ts', '**/cli/**', '**/mcp.ts', '**/engine.ts']) {
    assert.ok(reporters.includes(forbidden), `reporters must not import ${forbidden}`);
  }
  const source = patternsOf('src/**/*.ts').flatMap((pattern) => pattern.group ?? []);
  for (const forbidden of ['**/test/**', '**/scripts/**', '**/dist/**', '**/packages/**']) {
    assert.ok(source.includes(forbidden), `src must not import ${forbidden}`);
  }
});

test('eslint: the vocabulary block runs last and allows only the pair and bare packages', () => {
  const general = layering.findIndex((entry) => entry.files?.includes('src/**/*.ts'));
  const vocabulary = layering.findIndex((entry) => entry.files?.includes('src/types.ts'));
  assert.ok(general >= 0 && vocabulary > general, 'the vocabulary block has to win for its files');

  const regex = patternsOf('src/types.ts').find((pattern) => pattern.regex)?.regex;
  assert.ok(regex, 'the vocabulary block needs a regex');
  const matcher = new RegExp(regex, 'u');
  for (const allowed of ['./types.ts', './ast.ts', 'web-tree-sitter']) {
    assert.equal(matcher.test(allowed), false, `${allowed} must stay allowed`);
  }
  for (const forbidden of ['./engine.ts', './deps/paths.ts', '../types.ts']) {
    assert.equal(matcher.test(forbidden), true, `${forbidden} must be rejected`);
  }
});
