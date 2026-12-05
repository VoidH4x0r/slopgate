import assert from 'node:assert/strict';
import * as path from 'node:path';
import test from 'node:test';
import { isInsideRoot } from '../src/mcp.ts';
import { call, makeServer } from './mcp-helpers.ts';

test('mcp: initialize echoes the requested protocol version', async () => {
  const server = makeServer();
  const response = await call(server, {
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: { protocolVersion: '2025-06-18' },
  });
  const result = response.result as {
    protocolVersion: string;
    capabilities: { tools: Record<string, never> };
    serverInfo: { name: string; version: string };
  };
  assert.equal(result.protocolVersion, '2025-06-18');
  assert.equal(result.serverInfo.name, 'slopgate');
  assert.equal(result.serverInfo.version, '0.1.0');
  assert.ok('tools' in result.capabilities);
});

test('mcp: initialized notification returns no response', async () => {
  const server = makeServer();
  assert.equal(await server.handle(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })), null);
});

test('mcp: notifications return no response and null ids are requests', async () => {
  const server = makeServer();
  assert.equal(
    await server.handle(JSON.stringify({ jsonrpc: '2.0', method: 'tools/list' })),
    null,
  );
  const response = await call(server, { jsonrpc: '2.0', id: null, method: 'tools/list' });
  assert.equal(response.id, null);
  assert.ok(response.result);
});

test('mcp: invalid jsonrpc and unknown protocol versions are rejected/fallback', async () => {
  const server = makeServer();
  const invalid = await call(server, { jsonrpc: '1.0', id: 1, method: 'tools/list' });
  assert.equal(invalid.error?.code, -32600);
  const init = await call(server, {
    jsonrpc: '2.0',
    id: 2,
    method: 'initialize',
    params: { protocolVersion: '9999-01-01' },
  });
  assert.equal(
    (init.result as { protocolVersion: string }).protocolVersion,
    '2024-11-05',
  );
});

test('mcp: malformed tools/call notifications return no response', async () => {
  const server = makeServer();
  assert.equal(
    await server.handle(
      JSON.stringify({ jsonrpc: '2.0', method: 'tools/call', params: { arguments: {} } }),
    ),
    null,
  );
});

test('mcp: fractional maxFindings is rejected', async () => {
  const server = makeServer();
  const response = await call(server, {
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: { name: 'scan_path', arguments: { path: '.', maxFindings: 0.5 } },
  });
  assert.equal(response.error?.code, -32602);
});

test('mcp: strict JSON-RPC validation rejects missing jsonrpc and bad id types', async () => {
  const server = makeServer();
  const missing = await call(server, { id: 1, method: 'tools/list' });
  assert.equal(missing.error?.code, -32600);
  const badId = await call(server, { jsonrpc: '2.0', id: true, method: 'tools/list' });
  assert.equal(badId.error?.code, -32600);
  const badArgs = await call(server, {
    jsonrpc: '2.0',
    id: 2,
    method: 'tools/call',
    params: { name: 'scan_path', arguments: [] },
  });
  assert.equal(badArgs.error?.code, -32602);
});

test('mcp: batch requests return an array and omit notifications', async () => {
  const server = makeServer();
  const response = await server.handle(
    JSON.stringify([
      { jsonrpc: '2.0', id: 1, method: 'tools/list' },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
    ]),
  );
  assert.ok(Array.isArray(response));
  assert.equal(response.length, 1);
  assert.equal(response[0]?.id, 1);
});

test('mcp: unknown methods and malformed input produce JSON-RPC errors', async () => {
  const server = makeServer();
  const unknown = await call(server, { jsonrpc: '2.0', id: 8, method: 'resources/list' });
  assert.equal(unknown.error?.code, -32601);

  const parseError = await call(server, { id: 7, method: 'tools/list' });
  assert.equal(parseError.error?.code, -32600);

  const noName = await call(server, {
    jsonrpc: '2.0',
    id: 9,
    method: 'tools/call',
    params: { arguments: {} },
  });
  assert.equal(noName.error?.code, -32602);
});

test('mcp: isInsideRoot accepts the root and its children, rejects siblings', () => {
  const root = path.resolve('repo-root');
  assert.equal(isInsideRoot(root, root), true);
  assert.equal(isInsideRoot(root, path.join(root, 'src', 'app.py')), true);
  assert.equal(isInsideRoot(root, path.join(root, '..data', 'x.py')), true);
  assert.equal(isInsideRoot(root, path.resolve('repo-root-sibling', 'x.py')), false);
  assert.equal(isInsideRoot(root, path.resolve('..', 'outside.py')), false);
});
