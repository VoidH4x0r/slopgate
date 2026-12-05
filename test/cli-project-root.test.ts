import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import test from 'node:test';
import { run } from './cli-helpers.ts';

test('cli: the nearest package config wins over the repo-root config', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'slopgate-monorepo-'));
  try {
    await mkdir(path.join(dir, '.git'));
    await mkdir(path.join(dir, 'packages', 'app'), { recursive: true });
    await writeFile(
      path.join(dir, '.slopgate.json'),
      '{"rules":{"py/stub-body":"error"}}',
    );
    await writeFile(
      path.join(dir, 'packages', 'app', '.slopgate.json'),
      '{"rules":{"py/stub-body":"off"}}',
    );
    await writeFile(path.join(dir, 'packages', 'app', 'app.py'), 'def stubbed():\n    pass\n');

    const packageScan = await run([path.join(dir, 'packages', 'app'), '--format', 'json']);
    assert.equal(packageScan.status, 0, packageScan.stderr);
    assert.deepEqual((JSON.parse(packageScan.stdout) as { findings: unknown[] }).findings, []);

    const rootScan = await run([dir, '--format', 'json']);
    assert.equal(rootScan.status, 1, rootScan.stderr);
    const rootPayload = JSON.parse(rootScan.stdout) as {
      findings: Array<{ severity: string }>;
    };
    assert.ok(rootPayload.findings.some((finding) => finding.severity === 'error'));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('cli: config globs are project-root-relative for subdirectory and file scans', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'slopgate-config-globs-'));
  try {
    await mkdir(path.join(dir, '.git'));
    await mkdir(path.join(dir, 'src', 'generated'), { recursive: true });
    await writeFile(path.join(dir, 'src', 'app.py'), 'def stubbed():\n    pass\n');
    await writeFile(path.join(dir, 'src', 'generated', 'g.py'), 'def generated_stub():\n    pass\n');

    await writeFile(path.join(dir, '.slopgate.json'), '{"include":["src/app.py"]}\n');
    const directory = await run([path.join(dir, 'src'), '--no-color']);
    assert.equal(directory.status, 1, directory.stderr);
    assert.match(directory.stdout, /^src\/app\.py$/m);
    assert.doesNotMatch(directory.stdout, /generated\/g\.py/);

    const single = await run([path.join(dir, 'src', 'app.py'), '--no-color']);
    assert.equal(single.status, 1, single.stderr);
    assert.match(single.stdout, /^src\/app\.py$/m);

    await writeFile(path.join(dir, '.slopgate.json'), '{"exclude":["src/generated/**"]}\n');
    const excluded = await run([path.join(dir, 'src'), '--no-color']);
    assert.equal(excluded.status, 1, excluded.stderr);
    assert.doesNotMatch(excluded.stdout, /generated\/g\.py/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('cli: a root config still governs a child package with its own manifest', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'slopgate-config-child-'));
  try {
    await mkdir(path.join(dir, '.git'));
    await mkdir(path.join(dir, 'backend', 'generated'), { recursive: true });
    await writeFile(
      path.join(dir, 'backend', 'pyproject.toml'),
      '[project]\nname = "backend"\nversion = "0.0.0"\ndependencies = []\n',
    );
    await writeFile(path.join(dir, 'backend', 'app.py'), 'def stubbed():\n    pass\n');
    await writeFile(
      path.join(dir, 'backend', 'generated', 'g.py'),
      'def generated_stub():\n    pass\n',
    );
    await writeFile(path.join(dir, '.slopgate.json'), '{"include":["backend/app.py"]}\n');
    const included = await run([path.join(dir, 'backend'), '--no-color']);
    assert.equal(included.status, 1, included.stderr);
    assert.match(included.stdout, /^backend\/app\.py$/m);
    assert.doesNotMatch(included.stdout, /generated\/g\.py/);

    await writeFile(path.join(dir, '.slopgate.json'), '{"exclude":["backend/generated/**"]}\n');
    const excluded = await run([path.join(dir, 'backend'), '--no-color']);
    assert.equal(excluded.status, 1, excluded.stderr);
    assert.doesNotMatch(excluded.stdout, /generated\/g\.py/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('cli: a monorepo root scan uses the nearest project manifest', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'slopgate-monorepo-root-'));
  try {
    await mkdir(path.join(dir, '.git'));
    await mkdir(path.join(dir, 'backend'), { recursive: true });
    await writeFile(
      path.join(dir, 'backend', 'pyproject.toml'),
      '[project]\nname = "backend"\nversion = "0.0.0"\ndependencies = ["django"]\n',
    );
    await writeFile(path.join(dir, 'backend', 'app.py'), 'import django\n');

    const root = await run([dir, '--no-color']);
    assert.equal(root.status, 0, root.stderr);
    assert.doesNotMatch(root.stdout, /phantom-import/);

    const backend = await run([path.join(dir, 'backend'), '--no-color']);
    assert.equal(backend.status, 0, backend.stderr);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('cli: --exclude is relative to the project when no config file exists', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'slopgate-exclude-noconfig-'));
  try {
    await mkdir(path.join(dir, '.git'));
    await mkdir(path.join(dir, 'packages', 'app', 'generated'), { recursive: true });
    await writeFile(
      path.join(dir, 'packages', 'app', 'package.json'),
      '{"name":"app","private":true}\n',
    );
    await writeFile(path.join(dir, 'packages', 'app', 'app.py'), 'def stubbed():\n    pass\n');
    await writeFile(
      path.join(dir, 'packages', 'app', 'generated', 'g.py'),
      'def generated_stub():\n    pass\n',
    );

    const result = await run([
      path.join(dir, 'packages', 'app'),
      '--exclude',
      'generated/**',
      '--no-color',
    ]);
    assert.equal(result.status, 1, result.stderr);
    assert.doesNotMatch(result.stdout, /generated\/g\.py/);
    assert.match(result.stdout, /^packages\/app\/app\.py$/m);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('cli: a nested package does not hide ancestor manifests or sibling modules', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'slopgate-ancestor-index-'));
  try {
    await mkdir(path.join(dir, '.git'));
    await mkdir(path.join(dir, 'assets'), { recursive: true });
    await mkdir(path.join(dir, 'packages', 'app'), { recursive: true });
    await mkdir(path.join(dir, 'lib'), { recursive: true });
    await writeFile(
      path.join(dir, 'pyproject.toml'),
      '[project]\nname = "root"\nversion = "0.0.0"\ndependencies = ["requests"]\n',
    );
    await writeFile(path.join(dir, 'assets', 'package.json'), '{"name":"assets","private":true}\n');
    await writeFile(path.join(dir, 'assets', 'build.py'), 'import requests\n');
    await writeFile(path.join(dir, 'lib', 'util.py'), 'def f():\n    return 1\n');
    await writeFile(path.join(dir, 'packages', 'app', 'package.json'), '{"name":"app","private":true}\n');
    await writeFile(path.join(dir, 'packages', 'app', 'app.py'), 'from lib.util import f\n');

    const assets = await run([path.join(dir, 'assets'), '--no-color']);
    assert.equal(assets.status, 0, assets.stderr);
    const app = await run([path.join(dir, 'packages', 'app'), '--no-color']);
    assert.equal(app.status, 0, app.stderr);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('cli: a non-git package sees sibling modules from a workspace cwd', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'slopgate-cwd-crosspkg-'));
  try {
    await mkdir(path.join(dir, 'project', 'lib'), { recursive: true });
    await mkdir(path.join(dir, 'project', 'packages', 'app'), { recursive: true });
    await writeFile(path.join(dir, 'project', 'lib', 'util.py'), 'def f():\n    return 1\n');
    await writeFile(
      path.join(dir, 'project', 'packages', 'app', 'pyproject.toml'),
      '[project]\nname = "app"\nversion = "0.0.0"\ndependencies = []\n',
    );
    await writeFile(
      path.join(dir, 'project', 'packages', 'app', 'app.py'),
      'from lib.util import f\n',
    );

    // cwd is the parent of the project root, so ancestor-chain indexing (not
    // just lookup-root indexing) is required to see project/lib. The relative
    // target also proves the CLI uses the injected cwd rather than process.cwd.
    const result = await run(['project/packages/app', '--no-color'], dir);
    assert.equal(result.status, 0, result.stderr);
    assert.doesNotMatch(result.stdout, /phantom-import/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('cli: a subdirectory scan sees Python modules outside the target', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'slopgate-local-modules-'));
  try {
    await mkdir(path.join(dir, '.git'));
    await mkdir(path.join(dir, 'src'), { recursive: true });
    await mkdir(path.join(dir, 'lib'), { recursive: true });
    await writeFile(
      path.join(dir, 'pyproject.toml'),
      '[project]\nname = "root"\nversion = "0.0.0"\ndependencies = []\n',
    );
    await writeFile(path.join(dir, 'lib', 'util.py'), 'def f():\n    return 1\n');
    await writeFile(path.join(dir, 'src', 'app.py'), 'from lib.util import f\n\nx = f()\n');

    const result = await run([path.join(dir, 'src'), '--no-color']);
    assert.equal(result.status, 0, result.stderr);
    assert.doesNotMatch(result.stdout, /phantom-import/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('cli: a nested package.json does not select the wrong language project', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'slopgate-mixed-projects-'));
  try {
    await mkdir(path.join(dir, '.git'));
    await mkdir(path.join(dir, 'assets'), { recursive: true });
    await writeFile(
      path.join(dir, 'pyproject.toml'),
      '[project]\nname = "root"\nversion = "0.0.0"\ndependencies = ["requests"]\n',
    );
    await writeFile(path.join(dir, 'assets', 'package.json'), '{"name":"assets","private":true}\n');
    await writeFile(path.join(dir, 'assets', 'build.py'), 'import requests\n');

    const result = await run([dir, '--no-color']);
    assert.equal(result.status, 0, result.stderr);
    assert.doesNotMatch(result.stdout, /phantom-import/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('cli: registry indexing respects config excludes', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'slopgate-registry-exclude-'));
  try {
    await mkdir(path.join(dir, '.git'));
    await mkdir(path.join(dir, 'src'), { recursive: true });
    await mkdir(path.join(dir, 'fixtures', 'x'), { recursive: true });
    await writeFile(
      path.join(dir, 'pyproject.toml'),
      '[project]\nname = "root"\nversion = "0.0.0"\ndependencies = []\n',
    );
    await writeFile(path.join(dir, 'fixtures', 'x', 'phantom_helper.py'), 'def f():\n    return 1\n');
    await writeFile(path.join(dir, 'src', 'app.py'), 'import phantom_helper\n');
    await writeFile(path.join(dir, '.slopgate.json'), '{"exclude":["fixtures/**"]}\n');

    const result = await run([path.join(dir, 'src'), '--no-color']);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stdout, /py\/phantom-import/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('cli: nested requirements-dev.txt marks a Python project', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'slopgate-python-marker-'));
  try {
    await mkdir(path.join(dir, '.git'));
    await mkdir(path.join(dir, 'backend', 'src'), { recursive: true });
    await writeFile(path.join(dir, 'backend', 'requirements-dev.txt'), 'requests>=2\n');
    await writeFile(path.join(dir, 'backend', 'src', 'app.py'), 'import requests\n');

    const result = await run([path.join(dir, 'backend', 'src'), '--no-color']);
    assert.equal(result.status, 0, result.stderr);
    assert.doesNotMatch(result.stdout, /phantom-import/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('cli: Vite tsconfig.app paths provide aliases', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'slopgate-vite-alias-'));
  try {
    await mkdir(path.join(dir, '.git'));
    await mkdir(path.join(dir, 'src', 'ui'), { recursive: true });
    await writeFile(path.join(dir, 'package.json'), '{"name":"app","private":true}\n');
    await writeFile(
      path.join(dir, 'tsconfig.json'),
      '{"files":[],"references":[{"path":"./tsconfig.app.json"}]}\n',
    );
    await writeFile(
      path.join(dir, 'tsconfig.app.json'),
      '{"compilerOptions":{"baseUrl":".","paths":{"@ui/*":["./src/ui/*"]}}}\n',
    );
    await writeFile(path.join(dir, 'src', 'ui', 'helper.ts'), 'export const value = 1;\n');
    await writeFile(path.join(dir, 'src', 'main.ts'), "import { value } from '@ui/helper';\nexport { value };\n");

    const result = await run([dir, '--no-color']);
    assert.equal(result.status, 0, result.stderr);
    assert.doesNotMatch(result.stdout, /phantom-import/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('cli: single-file and subdirectory scans use the repository project root', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'slopgate-project-root-'));
  try {
    await mkdir(path.join(dir, '.git'));
    await mkdir(path.join(dir, 'src'), { recursive: true });
    await writeFile(
      path.join(dir, 'pyproject.toml'),
      '[project]\nname = "root"\nversion = "0.0.0"\ndependencies = ["requests"]\n',
    );
    await writeFile(path.join(dir, 'src', 'util.py'), 'def helper():\n    return 1\n');
    await writeFile(
      path.join(dir, 'src', 'app.py'),
      'import requests\nfrom util import helper\n\ndef stubbed():\n    pass\n',
    );
    await writeFile(
      path.join(dir, 'package.json'),
      '{"name":"root","private":true,"dependencies":{}}\n',
    );
    await writeFile(path.join(dir, 'src', 'agent.ts'), "import { x } from 'ghost';\nexport const y = x;\n");

    const single = await run([path.join(dir, 'src', 'app.py'), '--no-color']);
    assert.equal(single.status, 1, single.stderr);
    assert.match(single.stdout, /^src\/app\.py$/m);
    assert.doesNotMatch(single.stdout, /not declared/);
    assert.match(single.stdout, /py\/stub-body/);

    const directory = await run([path.join(dir, 'src'), '--no-color']);
    assert.equal(directory.status, 1, directory.stderr);
    assert.match(directory.stdout, /^src\/app\.py$/m);
    assert.doesNotMatch(directory.stdout, /not declared/);
    assert.match(directory.stdout, /ts\/phantom-import/);
    assert.match(directory.stdout, /^src\/agent\.ts$/m);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('cli: reports from a subdirectory use repo-relative paths', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'slopgate-paths-'));
  try {
    await mkdir(path.join(dir, '.git'));
    await mkdir(path.join(dir, 'src'));
    await writeFile(path.join(dir, 'src', 'a.py'), 'def root_stub():\n    pass\n');
    const target = path.join(dir, 'src');

    const json = await run([target, '--format', 'json', '--fail-on', 'none']);
    assert.equal(json.status, 0, json.stderr);
    const payload = JSON.parse(json.stdout) as { findings: Array<{ file: string }> };
    assert.ok(payload.findings.length > 0);
    assert.ok(payload.findings.every((finding) => finding.file === 'src/a.py'));

    const sarif = await run([target, '--format', 'sarif', '--fail-on', 'none']);
    assert.equal(sarif.status, 0, sarif.stderr);
    const sarifPayload = JSON.parse(sarif.stdout) as {
      runs: Array<{ results: Array<{ locations: Array<{ physicalLocation: { artifactLocation: { uri: string } } }> }> }>;
    };
    assert.equal(sarifPayload.runs[0]?.results[0]?.locations[0]?.physicalLocation.artifactLocation.uri, 'src/a.py');

    const github = await run([target, '--format', 'github', '--fail-on', 'none']);
    assert.equal(github.status, 0, github.stderr);
    assert.match(github.stdout, /file=src\/a\.py/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('cli: repository-root config applies to subdirectory and file scans', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'slopgate-root-config-'));
  try {
    await mkdir(path.join(dir, '.git'));
    await mkdir(path.join(dir, 'src'));
    await writeFile(
      path.join(dir, '.slopgate.json'),
      '{"rules":{"py/stub-body":"off"}}',
    );
    await writeFile(path.join(dir, 'src', 'a.py'), 'def stubbed():\n    pass\n');

    for (const target of [dir, path.join(dir, 'src'), path.join(dir, 'src', 'a.py')]) {
      const result = await run([target, '--format', 'json']);
      assert.equal(result.status, 0, result.stderr);
      const payload = JSON.parse(result.stdout) as { findings: unknown[] };
      assert.deepEqual(payload.findings, []);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
