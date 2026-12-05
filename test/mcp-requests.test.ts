import assert from 'node:assert/strict';
import test from 'node:test';
import { call, finding, makeServer, scanResult } from './mcp-helpers.ts';

function textOf(response: { result?: unknown }): string {
  const content = (response.result as { content?: Array<{ text?: string }> } | undefined)?.content;
  return content?.[0]?.text ?? '';
}

test('mcp: ping answers a request and stays silent as a notification', async () => {
  const server = makeServer();
  const response = await call(server, { jsonrpc: '2.0', id: 30, method: 'ping' });
  assert.deepEqual(response.result, {});
  assert.equal(await server.handle(JSON.stringify({ jsonrpc: '2.0', method: 'ping' })), null);
});

test('mcp: an initialized notification with an id still gets a reply', async () => {
  const server = makeServer();
  const response = await call(server, { jsonrpc: '2.0', id: 31, method: 'notifications/initialized' });
  assert.deepEqual(response.result, {});
});

test('mcp: an unknown tool name is a protocol error, not a tool result', async () => {
  const server = makeServer();
  const response = await call(server, {
    jsonrpc: '2.0',
    id: 32,
    method: 'tools/call',
    params: { name: 'deploy', arguments: {} },
  });
  assert.equal(response.error?.code, -32602);
  assert.match(response.error?.message ?? '', /Unknown tool: deploy/);
});

test('mcp: tools/call arguments must be an object', async () => {
  const server = makeServer();
  const response = await call(server, {
    jsonrpc: '2.0',
    id: 33,
    method: 'tools/call',
    params: { name: 'scan_path', arguments: 'text' },
  });
  assert.equal(response.error?.code, -32602);
  assert.match(response.error?.message ?? '', /arguments must be an object/);
});

test('mcp: maxFindings must be a positive integer', async () => {
  const server = makeServer();
  for (const maxFindings of [0, -1, 1.5, 'many']) {
    const response = await call(server, {
      jsonrpc: '2.0',
      id: 34,
      method: 'tools/call',
      params: { name: 'scan_path', arguments: { maxFindings } },
    });
    assert.equal(response.error?.code, -32602, String(maxFindings));
    assert.match(response.error?.message ?? '', /positive integer/, String(maxFindings));
  }
});

test('mcp: a non-string path is refused by the path tools', async () => {
  const server = makeServer();
  for (const name of ['scan_path', 'preview_fix']) {
    const response = await call(server, {
      jsonrpc: '2.0',
      id: 35,
      method: 'tools/call',
      params: { name, arguments: { path: 42 } },
    });
    assert.equal((response.result as { isError?: boolean }).isError, true, name);
    assert.match(textOf(response), /requires a string path/, name);
  }
});

test('mcp: preview_fix reports a scan that matched nothing', async () => {
  const server = makeServer({ scan: async () => scanResult([], 0) });
  const response = await call(server, {
    jsonrpc: '2.0',
    id: 36,
    method: 'tools/call',
    params: { name: 'preview_fix', arguments: {} },
  });
  assert.match(textOf(response), /No files matched under/);
});

test('mcp: maxFindings caps the list and warnings are printed', async () => {
  const server = makeServer({
    scan: async () => ({
      ...scanResult([finding(), finding({ ruleId: 'py/stub-body' })]),
      warnings: ['rule ts/broken crashed'],
    }),
  });
  const response = await call(server, {
    jsonrpc: '2.0',
    id: 37,
    method: 'tools/call',
    params: { name: 'scan_path', arguments: { maxFindings: 1 } },
  });
  const text = textOf(response);
  assert.match(text, /Showing the first 1 of 2/);
  assert.match(text, /warning: rule ts\/broken crashed/);
});

test('mcp: warnings are printed when nothing is above the threshold', async () => {
  const server = makeServer({
    scan: async () => ({ ...scanResult([], 3), warnings: ['app.py could not be parsed'] }),
  });
  const response = await call(server, {
    jsonrpc: '2.0',
    id: 38,
    method: 'tools/call',
    params: { name: 'scan_path', arguments: {} },
  });
  const text = textOf(response);
  assert.match(text, /No findings above the confidence threshold/);
  assert.match(text, /warning: app.py could not be parsed/);
});

test('mcp: explain_rule without a ruleId names the missing parameter', async () => {
  const server = makeServer();
  const response = await call(server, {
    jsonrpc: '2.0',
    id: 39,
    method: 'tools/call',
    params: { name: 'explain_rule', arguments: {} },
  });
  assert.equal((response.result as { isError?: boolean }).isError, true);
  assert.match(textOf(response), /Unknown rule: \(missing ruleId\)/);
});
