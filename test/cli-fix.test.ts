import assert from 'node:assert/strict';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import test from 'node:test';
import { run } from './cli-helpers.ts';
import { ROOT } from './helpers.ts';

test('cli: --fix applies safe unreachable edits and re-scans', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'slopgate-cli-fix-'));
  try {
    await writeFile(path.join(dir, 'app.py'), 'def f():\n    return 1\n    print("dead")\n');
    const result = await run([dir, '--fix', '--no-color']);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stderr, /fixed 1 finding/);
    assert.equal(await readFile(path.join(dir, 'app.py'), 'utf8'), 'def f():\n    return 1\n');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('cli: --fix-dry-run does not write and keeps machine output valid', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'slopgate-cli-fix-dry-'));
  try {
    const original = 'def f():\n    return 1\n    print("dead")\n';
    await writeFile(path.join(dir, 'app.py'), original);
    const result = await run([dir, '--fix-dry-run', '--format', 'json']);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /would fix 1 finding/);
    assert.equal(await readFile(path.join(dir, 'app.py'), 'utf8'), original);
    assert.doesNotThrow(() => JSON.parse(result.stdout));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('cli: --fix respects the baseline and leaves known findings untouched', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'slopgate-cli-fix-baseline-'));
  try {
    const file = path.join(dir, 'app.py');
    await writeFile(file, 'def f():\n    return 1\n    print("dead")\n');
    const baseline = await run([dir, '--write-baseline', '--no-color']);
    assert.equal(baseline.status, 0, baseline.stderr);
    const original = await readFile(file, 'utf8');
    const result = await run([dir, '--fix', '--no-color']);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stderr, /no safe fixes available/);
    assert.equal(await readFile(file, 'utf8'), original);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('cli: --fix with JSON still writes and emits valid JSON', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'slopgate-cli-fix-json-'));
  try {
    await writeFile(path.join(dir, 'app.py'), 'def f():\n    return 1\n    print("dead")\n');
    const result = await run([dir, '--fix', '--format', 'json']);
    assert.equal(result.status, 0, result.stderr);
    assert.doesNotThrow(() => JSON.parse(result.stdout));
    assert.doesNotMatch(result.stdout, /dead/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('cli: --fix honours --rule and leaves other findings alone', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'slopgate-cli-fix-rule-'));
  try {
    const file = path.join(dir, 'app.py');
    await writeFile(file, 'import missing_sdk\n\ndef f():\n    return 1\n    print("dead")\n');
    const result = await run([dir, '--fix', '--rule', 'py/unreachable', '--no-color']);
    assert.equal(result.status, 0, result.stderr);
    const text = await readFile(file, 'utf8');
    assert.match(text, /import missing_sdk/);
    assert.doesNotMatch(text, /print\("dead"\)/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('cli: --fix supports SARIF output', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'slopgate-cli-fix-sarif-'));
  try {
    await writeFile(path.join(dir, 'app.py'), 'def f():\n    return 1\n    print("dead")\n');
    const result = await run([dir, '--fix', '--format', 'sarif']);
    assert.equal(result.status, 0, result.stderr);
    const payload = JSON.parse(result.stdout) as { version: string };
    assert.equal(payload.version, '2.1.0');
    assert.doesNotMatch(await readFile(path.join(dir, 'app.py'), 'utf8'), /dead/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('cli: --fix supports github output and quiet mode', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'slopgate-cli-fix-github-'));
  try {
    await writeFile(path.join(dir, 'app.py'), 'def f():\n    return 1\n    print("dead")\n');
    const result = await run([dir, '--fix', '--format', 'github', '--quiet']);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /::notice title=slopgate::/);
    assert.equal(result.stderr, '');
    assert.doesNotMatch(await readFile(path.join(dir, 'app.py'), 'utf8'), /dead/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('cli: --fix supports --confidence and --verbose', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'slopgate-cli-fix-verbose-'));
  try {
    await writeFile(path.join(dir, 'app.py'), 'def f():\n    return 1\n    print("dead")\n');
    const result = await run([dir, '--fix', '--confidence', 'medium', '--verbose', '--no-color']);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stderr, /fixed 1 finding/);
    assert.match(result.stdout, /config:/);
    assert.doesNotMatch(await readFile(path.join(dir, 'app.py'), 'utf8'), /dead/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('cli: --fix with --diff fixes findings on changed lines', { skip: process.env.SLOPGATE_SANDBOX === '1' }, async () => {
  const dir = await mkdtemp(path.join(ROOT, '.tmp-fix-diff-'));
  try {
    await writeFile(path.join(dir, 'app.py'), 'def f():\n    return 1\n    print("dead")\n');
    const result = await run([dir, '--fix', '--diff=HEAD', '--no-color']);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stderr, /fixed 1 finding/);
    assert.doesNotMatch(await readFile(path.join(dir, 'app.py'), 'utf8'), /dead/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('cli: --fix-dry-run works on a read-only file', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'slopgate-cli-fix-readonly-'));
  const file = path.join(dir, 'app.py');
  try {
    await writeFile(file, 'def f():\n    return 1\n    print("dead")\n');
    await chmod(file, 0o444);
    const result = await run([dir, '--fix-dry-run', '--no-color']);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /would fix 1 finding/);
    assert.match(await readFile(file, 'utf8'), /dead/);
  } finally {
    await chmod(file, 0o644).catch(() => undefined);
    await rm(dir, { recursive: true, force: true });
  }
});

test('cli: --fix rejects --write-baseline', async () => {
  const result = await run(['fixtures/demo', '--fix', '--write-baseline']);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /cannot be combined/);
});
