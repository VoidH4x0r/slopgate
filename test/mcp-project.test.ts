import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import test from 'node:test';
import { writeBaseline } from '../src/baseline.ts';
import { DEFAULT_CONFIG } from '../src/config.ts';
import { createMcpServer, defaultMcpDeps } from '../src/mcp.ts';
import { call } from './mcp-helpers.ts';

test('mcp: a monorepo root scan uses each backend manifest', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'slopgate-mcp-monorepo-'));
  try {
    await mkdir(path.join(dir, '.git'));
    await mkdir(path.join(dir, 'backend'), { recursive: true });
    await writeFile(
      path.join(dir, 'backend', 'pyproject.toml'),
      '[project]\nname = "backend"\nversion = "0.0.0"\ndependencies = ["django"]\n',
    );
    await writeFile(path.join(dir, 'backend', 'app.py'), 'import django\n');

    const deps = defaultMcpDeps(dir, '0.1.0');
    const server = createMcpServer({ ...deps, config: DEFAULT_CONFIG });
    for (const target of ['.', 'backend']) {
      const response = await call(server, {
        jsonrpc: '2.0',
        id: 17,
        method: 'tools/call',
        params: { name: 'scan_path', arguments: { path: target } },
      });
      const text =
        (response.result as { content: Array<{ text: string }> }).content[0]?.text ?? '';
      assert.doesNotMatch(text, /phantom-import/, target);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('mcp: registry and config caches observe filesystem changes', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'slopgate-mcp-cache-'));
  try {
    await mkdir(path.join(dir, '.git'));
    await writeFile(path.join(dir, 'app.py'), 'import newlib\n');
    const deps = defaultMcpDeps(dir, '0.1.0');
    const server = createMcpServer({ ...deps, config: DEFAULT_CONFIG });

    const first = await call(server, {
      jsonrpc: '2.0',
      id: 18,
      method: 'tools/call',
      params: { name: 'scan_path', arguments: { path: '.' } },
    });
    assert.match(
      (first.result as { content: Array<{ text: string }> }).content[0]?.text ?? '',
      /py\/phantom-import/,
    );

    await mkdir(path.join(dir, 'newlib'));
    await writeFile(path.join(dir, 'newlib', '__init__.py'), '');
    const second = await call(server, {
      jsonrpc: '2.0',
      id: 19,
      method: 'tools/call',
      params: { name: 'scan_path', arguments: { path: '.' } },
    });
    assert.doesNotMatch(
      (second.result as { content: Array<{ text: string }> }).content[0]?.text ?? '',
      /py\/phantom-import/,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('mcp: config changes invalidate the cached config', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'slopgate-mcp-config-cache-'));
  try {
    await mkdir(path.join(dir, '.git'));
    await writeFile(path.join(dir, 'app.py'), 'def stubbed():\n    pass\n');
    await writeFile(path.join(dir, '.slopgate.json'), '{"rules":{"py/stub-body":"off"}}\n');
    const deps = defaultMcpDeps(dir, '0.1.0');
    const server = createMcpServer({ ...deps, config: DEFAULT_CONFIG });

    const off = await call(server, {
      jsonrpc: '2.0',
      id: 21,
      method: 'tools/call',
      params: { name: 'scan_path', arguments: { path: '.' } },
    });
    assert.doesNotMatch(
      (off.result as { content: Array<{ text: string }> }).content[0]?.text ?? '',
      /py\/stub-body/,
    );

    await writeFile(path.join(dir, '.slopgate.json'), '{}\n');
    const on = await call(server, {
      jsonrpc: '2.0',
      id: 22,
      method: 'tools/call',
      params: { name: 'scan_path', arguments: { path: '.' } },
    });
    assert.match(
      (on.result as { content: Array<{ text: string }> }).content[0]?.text ?? '',
      /py\/stub-body/,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('mcp: scan_path uses the nearest package config, like the CLI', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'slopgate-mcp-config-'));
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

    const deps = defaultMcpDeps(dir, '0.1.0');
    const server = createMcpServer({ ...deps, config: DEFAULT_CONFIG });
    const packageResponse = await call(server, {
      jsonrpc: '2.0',
      id: 11,
      method: 'tools/call',
      params: { name: 'scan_path', arguments: { path: 'packages/app' } },
    });
    const packageText =
      (packageResponse.result as { content: Array<{ text: string }> }).content[0]?.text ?? '';
    assert.match(packageText, /0 finding\(s\)/);
    assert.doesNotMatch(packageText, /py\/stub-body/);

    const rootResponse = await call(server, {
      jsonrpc: '2.0',
      id: 12,
      method: 'tools/call',
      params: { name: 'scan_path', arguments: { path: '.' } },
    });
    const rootText =
      (rootResponse.result as { content: Array<{ text: string }> }).content[0]?.text ?? '';
    assert.match(rootText, /py\/stub-body/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('mcp: a single-file scan_path resolves the repository project root', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'slopgate-mcp-file-root-'));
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

    const deps = defaultMcpDeps(dir, '0.1.0');
    const server = createMcpServer({ ...deps, config: DEFAULT_CONFIG });
    const response = await call(server, {
      jsonrpc: '2.0',
      id: 16,
      method: 'tools/call',
      params: { name: 'scan_path', arguments: { path: 'src/app.py' } },
    });
    const text =
      (response.result as { content: Array<{ text: string }> }).content[0]?.text ?? '';
    assert.match(text, /src\/app\.py:4:1/);
    assert.doesNotMatch(text, /not declared/);
    assert.match(text, /py\/stub-body/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('mcp: scan_path reports paths relative to the MCP root', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'slopgate-mcp-paths-'));
  try {
    await mkdir(path.join(dir, '.git'));
    await mkdir(path.join(dir, 'packages', 'app'), { recursive: true });
    await writeFile(path.join(dir, 'packages', 'app', 'app.py'), 'def stubbed():\n    pass\n');

    const deps = defaultMcpDeps(dir, '0.1.0');
    const server = createMcpServer({ ...deps, config: DEFAULT_CONFIG });
    const response = await call(server, {
      jsonrpc: '2.0',
      id: 13,
      method: 'tools/call',
      params: { name: 'scan_path', arguments: { path: 'packages/app' } },
    });
    const text =
      (response.result as { content: Array<{ text: string }> }).content[0]?.text ?? '';
    assert.match(text, /packages\/app\/app\.py:1:1/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('mcp: the target config confidence is the default for scan_path', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'slopgate-mcp-confidence-'));
  try {
    await mkdir(path.join(dir, '.git'));
    await mkdir(path.join(dir, 'packages', 'app'), { recursive: true });
    await writeFile(
      path.join(dir, 'packages', 'app', '.slopgate.json'),
      '{"confidence":"medium"}',
    );
    await writeFile(
      path.join(dir, 'packages', 'app', 'app.py'),
      [
        'def f():',
        '    try:',
        '        run()',
        '    # best effort; ignore the error',
        '    except Exception:',
        '        pass',
      ].join('\n'),
    );

    const deps = defaultMcpDeps(dir, '0.1.0');
    const server = createMcpServer({ ...deps, config: DEFAULT_CONFIG });
    const response = await call(server, {
      jsonrpc: '2.0',
      id: 14,
      method: 'tools/call',
      params: { name: 'scan_path', arguments: { path: 'packages/app' } },
    });
    const text =
      (response.result as { content: Array<{ text: string }> }).content[0]?.text ?? '';
    assert.match(text, /py\/swallowed-exception/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('mcp: a root baseline suppresses subdirectory and file scans', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'slopgate-mcp-baseline-'));
  try {
    await mkdir(path.join(dir, '.git'));
    await mkdir(path.join(dir, 'packages', 'lib'), { recursive: true });
    await writeFile(path.join(dir, 'packages', 'lib', 'app.py'), 'def stubbed():\n    pass\n');

    const deps = defaultMcpDeps(dir, '0.1.0');
    const initial = await deps.scan(path.join(dir, 'packages', 'lib'));
    const entry = initial.findings[0];
    assert.ok(entry);
    assert.equal(entry.file, 'packages/lib/app.py');
    await writeBaseline(path.join(dir, '.slopgate-baseline.json'), [entry]);

    const server = createMcpServer({ ...deps, config: DEFAULT_CONFIG });
    for (const target of ['packages/lib', 'packages/lib/app.py', '.']) {
      const response = await call(server, {
        jsonrpc: '2.0',
        id: 15,
        method: 'tools/call',
        params: { name: 'scan_path', arguments: { path: target } },
      });
      const text =
        (response.result as { content: Array<{ text: string }> }).content[0]?.text ?? '';
      assert.match(text, /0 finding\(s\)/, target);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
