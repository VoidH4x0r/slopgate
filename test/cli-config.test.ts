import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import test from 'node:test';
import { run } from './cli-helpers.ts';
import { ROOT } from './helpers.ts';

test('cli: a config value from Object.prototype is rejected', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'slopgate-cfg-'));
  try {
    await mkdir(path.join(dir, '.git'));
    await writeFile(path.join(dir, '.slopgate.json'), '{"confidence":"toString"}');
    await writeFile(path.join(dir, 'app.py'), 'def f():\n    pass\n');
    const result = await run([dir, '--no-color']);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /confidence/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('cli: an unknown rule id in config exits 2 even with --quiet', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'slopgate-bad-rule-'));
  try {
    await mkdir(path.join(dir, '.git'));
    await writeFile(
      path.join(dir, '.slopgate.json'),
      '{"rules":{"py/does-not-exist":"off"}}',
    );
    await writeFile(path.join(dir, 'app.py'), 'def f():\n    pass\n');
    const result = await run([dir, '--quiet', '--no-color']);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /unknown rule in config: py\/does-not-exist/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('cli: --strict on a scan warns that it only affects init', async () => {
  const result = await run(['fixtures/clean', '--strict', '--no-color']);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /--strict only affects `init`/);
});

test('cli: init --strict writes medium confidence and fail-on into config and workflow', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'slopgate-init-strict-'));
  try {
    await mkdir(path.join(dir, '.git'));
    const result = await run(['init', dir, '--strict']);
    assert.equal(result.status, 0, result.stderr);
    const config = JSON.parse(
      await readFile(path.join(dir, '.slopgate.json'), 'utf8'),
    ) as { confidence: string; failOn: string };
    assert.equal(config.confidence, 'medium');
    assert.equal(config.failOn, 'medium');
    const workflow = await readFile(
      path.join(dir, '.github', 'workflows', 'slopgate.yml'),
      'utf8',
    );
    assert.match(workflow, /--confidence medium --fail-on medium/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('cli: init pins the current version instead of writing @latest', async () => {
  const dir = await mkdtemp(path.join(ROOT, 'test', '.tmp-init-'));
  try {
    await mkdir(path.join(dir, '.git'));
    const result = await run(['init', dir]);
    assert.equal(result.status, 0, result.stderr);
    const workflow = await readFile(path.join(dir, '.github', 'workflows', 'slopgate.yml'), 'utf8');
    assert.match(workflow, /@\d+\.\d+\.\d+ \. --fail-on high/);
    assert.ok(!workflow.includes('@latest'), 'the generated workflow must be reproducible');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('cli: init writes the config at the requested package and the workflow at the root', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'slopgate-init-package-'));
  try {
    await mkdir(path.join(dir, '.git'));
    await mkdir(path.join(dir, 'packages', 'app'), { recursive: true });
    const result = await run(['init', path.join(dir, 'packages', 'app')]);
    assert.equal(result.status, 0, result.stderr);
    await readFile(path.join(dir, 'packages', 'app', '.slopgate.json'), 'utf8');
    const workflow = await readFile(
      path.join(dir, '.github', 'workflows', 'slopgate.yml'),
      'utf8',
    );
    assert.match(workflow, /\/packages\/app|\.\/packages\/app/);
    await assert.rejects(
      readFile(path.join(dir, 'packages', 'app', '.github', 'workflows', 'slopgate.yml'), 'utf8'),
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('cli: init from a subdirectory writes at the repository root', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'slopgate-init-root-'));
  try {
    await mkdir(path.join(dir, '.git'));
    await mkdir(path.join(dir, 'src'));
    const result = await run(['init', path.join(dir, 'src')]);
    assert.equal(result.status, 0, result.stderr);
    await readFile(path.join(dir, 'src', '.slopgate.json'), 'utf8');
    const workflow = await readFile(
      path.join(dir, '.github', 'workflows', 'slopgate.yml'),
      'utf8',
    );
    assert.match(workflow, /\.\/src/);
    await assert.rejects(
      readFile(path.join(dir, 'src', '.github', 'workflows', 'slopgate.yml'), 'utf8'),
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
