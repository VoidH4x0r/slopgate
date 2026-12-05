import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import test from 'node:test';
import { run } from './cli-helpers.ts';

test('cli: a subdirectory --write-baseline preserves the root baseline', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'slopgate-baseline-merge-'));
  try {
    await mkdir(path.join(dir, '.git'));
    await mkdir(path.join(dir, 'src'), { recursive: true });
    await writeFile(path.join(dir, 'a.py'), 'def root_stub():\n    pass\n');
    await writeFile(path.join(dir, 'src', 'b.py'), 'def src_stub():\n    pass\n');

    const rootWrite = await run([dir, '--write-baseline', '--no-color']);
    assert.equal(rootWrite.status, 0, rootWrite.stderr);
    const srcWrite = await run([path.join(dir, 'src'), '--write-baseline', '--no-color']);
    assert.equal(srcWrite.status, 0, srcWrite.stderr);

    const scan = await run([dir, '--no-color']);
    assert.equal(scan.status, 0, scan.stderr);
    assert.match(scan.stdout, /hidden: 2 in baseline/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('cli: --write-baseline replaces scanned entries and prunes deleted files', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'slopgate-baseline-prune-'));
  try {
    await writeFile(path.join(dir, 'a.py'), 'def a():\n    pass\n');
    await writeFile(path.join(dir, 'b.py'), 'def b():\n    pass\n');
    assert.equal((await run([dir, '--write-baseline', '--no-color'])).status, 0);
    await rm(path.join(dir, 'b.py'));

    const rewritten = await run([dir, '--write-baseline', '--no-color']);
    assert.equal(rewritten.status, 0, rewritten.stderr);
    const baseline = JSON.parse(
      await readFile(path.join(dir, '.slopgate-baseline.json'), 'utf8'),
    ) as { entries: Array<{ file: string }> };
    assert.deepEqual(baseline.entries.map((entry) => entry.file), ['a.py']);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('cli: an explicitly requested baseline that does not exist exits 2', async () => {
  const result = await run(['fixtures/demo', '--baseline', 'no-such-baseline.json']);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /baseline file not found/);
});

test('cli: the default baseline is written and read at the repository root', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'slopgate-root-baseline-'));
  try {
    await mkdir(path.join(dir, '.git'));
    await mkdir(path.join(dir, 'src'));
    await writeFile(path.join(dir, 'src', 'a.py'), 'def stubbed():\n    pass\n');

    const write = await run([path.join(dir, 'src'), '--write-baseline']);
    assert.equal(write.status, 0, write.stderr);
    await readFile(path.join(dir, '.slopgate-baseline.json'), 'utf8');
    await assert.rejects(readFile(path.join(dir, 'src', '.slopgate-baseline.json'), 'utf8'));

    const rerun = await run([path.join(dir, 'src'), '--format', 'json']);
    assert.equal(rerun.status, 0, rerun.stderr);
    const payload = JSON.parse(rerun.stdout) as {
      findings: unknown[];
      summary: { baselined: number };
    };
    assert.deepEqual(payload.findings, []);
    assert.equal(payload.summary.baselined, 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('cli: baseline keys work across root, directory and file targets', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'slopgate-mixed-baseline-'));
  try {
    await mkdir(path.join(dir, '.git'));
    await mkdir(path.join(dir, 'src'));
    await writeFile(path.join(dir, 'src', 'a.py'), 'def stubbed():\n    pass\n');

    const rootWrite = await run([dir, '--write-baseline']);
    assert.equal(rootWrite.status, 0, rootWrite.stderr);
    const fileRead = await run([path.join(dir, 'src', 'a.py'), '--format', 'json']);
    assert.equal(fileRead.status, 0, fileRead.stderr);
    const filePayload = JSON.parse(fileRead.stdout) as {
      findings: unknown[];
      summary: { baselined: number };
    };
    assert.deepEqual(filePayload.findings, []);
    assert.equal(filePayload.summary.baselined, 1);

    await rm(path.join(dir, '.slopgate-baseline.json'), { force: true });
    const dirWrite = await run([path.join(dir, 'src'), '--write-baseline']);
    assert.equal(dirWrite.status, 0, dirWrite.stderr);
    const rootRead = await run([dir, '--format', 'json']);
    assert.equal(rootRead.status, 0, rootRead.stderr);
    const rootPayload = JSON.parse(rootRead.stdout) as {
      findings: unknown[];
      summary: { baselined: number };
    };
    assert.deepEqual(rootPayload.findings, []);
    assert.equal(rootPayload.summary.baselined, 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
