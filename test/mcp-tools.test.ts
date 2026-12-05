import assert from 'node:assert/strict';
import test from 'node:test';
import type { DiffSet } from '../src/diff.ts';
import { call, finding, makeServer, scanResult } from './mcp-helpers.ts';

test('mcp: tools/list exposes scan_diff, scan_path, list_rules, explain_rule and preview_fix', async () => {
  const server = makeServer();
  const response = await call(server, { jsonrpc: '2.0', id: 2, method: 'tools/list' });
  const result = response.result as { tools: Array<{ name: string; inputSchema: unknown }> };
  const names = result.tools.map((tool) => tool.name).sort();
  assert.deepEqual(names, ['explain_rule', 'list_rules', 'preview_fix', 'scan_diff', 'scan_path']);
  for (const tool of result.tools) assert.equal(typeof tool.inputSchema, 'object');
});

test('mcp: scan_path forwards the requested confidence into collection', async () => {
  let seen: string | undefined;
  const server = makeServer({
    scan: async (_root, confidence) => {
      seen = confidence;
      return scanResult([finding()]);
    },
  });
  await call(server, {
    jsonrpc: '2.0',
    id: 12,
    method: 'tools/call',
    params: { name: 'scan_path', arguments: { path: '.', confidence: 'medium' } },
  });
  assert.equal(seen, 'medium');
});

test('mcp: scan_path returns a text summary and respects confidence', async () => {
  const server = makeServer({
    scan: async () =>
      scanResult([
        finding(),
        finding({
          ruleId: 'py/stub-body',
          message: 'stub',
          confidence: 'medium',
          start: { line: 9, column: 1 },
          end: { line: 9, column: 5 },
        }),
      ]),
  });
  const response = await call(server, {
    jsonrpc: '2.0',
    id: 3,
    method: 'tools/call',
    params: { name: 'scan_path', arguments: {} },
  });
  const content = (response.result as { content: Array<{ text: string }> }).content[0]?.text ?? '';
  assert.match(content, /1 finding\(s\)/);
  assert.match(content, /py\/phantom-import/);
  assert.doesNotMatch(content, /py\/stub-body/);
});

test('mcp: scan_path with medium confidence includes medium findings', async () => {
  const server = makeServer({
    scan: async () => scanResult([finding({ confidence: 'medium', ruleId: 'py/stub-body' })]),
  });
  const response = await call(server, {
    jsonrpc: '2.0',
    id: 4,
    method: 'tools/call',
    params: { name: 'scan_path', arguments: { confidence: 'medium' } },
  });
  const content = (response.result as { content: Array<{ text: string }> }).content[0]?.text ?? '';
  assert.match(content, /py\/stub-body/);
});

test('mcp: scan_path reports zero matched files as a tool error', async () => {
  const server = makeServer({ scan: async () => scanResult([], 0) });
  const response = await call(server, {
    jsonrpc: '2.0',
    id: 6,
    method: 'tools/call',
    params: { name: 'scan_path', arguments: {} },
  });
  const result = response.result as { isError?: boolean; content: Array<{ text: string }> };
  assert.equal(result.isError, true);
  assert.match(result.content[0]?.text ?? '', /No files matched/);
});

test('mcp: scan_diff reports zero matched files as a tool error', async () => {
  const server = makeServer({ scan: async () => scanResult([], 0) });
  const response = await call(server, {
    jsonrpc: '2.0',
    id: 7,
    method: 'tools/call',
    params: { name: 'scan_diff', arguments: {} },
  });
  const result = response.result as { isError?: boolean; content: Array<{ text: string }> };
  assert.equal(result.isError, true);
  assert.match(result.content[0]?.text ?? '', /No files matched/);
});

test('mcp: scan_path refuses paths outside the repository root', async () => {
  const server = makeServer({ root: process.cwd() });
  const response = await call(server, {
    jsonrpc: '2.0',
    id: 5,
    method: 'tools/call',
    params: { name: 'scan_path', arguments: { path: '../../etc' } },
  });
  const result = response.result as { isError?: boolean; content: Array<{ text: string }> };
  assert.equal(result.isError, true);
  assert.match(result.content[0]?.text ?? '', /outside the repository root/);
});

test('mcp: scan_diff only reports findings on changed lines', async () => {
  const diff: DiffSet = { lines: new Map([['app.py', new Set([4])]]), full: new Set() };
  const server = makeServer({
    diff: async () => diff,
    scan: async () =>
      scanResult([
        finding({ start: { line: 4, column: 1 }, end: { line: 4, column: 5 } }),
        finding({
          ruleId: 'py/unreachable',
          message: 'unreachable',
          start: { line: 40, column: 1 },
          end: { line: 40, column: 5 },
        }),
      ]),
  });
  const response = await call(server, {
    jsonrpc: '2.0',
    id: 6,
    method: 'tools/call',
    params: { name: 'scan_diff', arguments: { base: 'origin/main' } },
  });
  const content = (response.result as { content: Array<{ text: string }> }).content[0]?.text ?? '';
  assert.match(content, /Diff since origin\/main/);
  assert.match(content, /py\/phantom-import/);
  assert.doesNotMatch(content, /py\/unreachable/);
});

test('mcp: explain_rule returns rule metadata', async () => {
  const server = makeServer();
  const response = await call(server, {
    jsonrpc: '2.0',
    id: 9,
    method: 'tools/call',
    params: { name: 'explain_rule', arguments: { ruleId: 'go/noop-test' } },
  });
  const content = (response.result as { content: Array<{ text: string }> }).content[0]?.text ?? '';
  assert.match(content, /go\/noop-test/);
  assert.match(content, /confidence: high/);
});

test('mcp: explain_rule rejects an unknown rule', async () => {
  const server = makeServer();
  const response = await call(server, {
    jsonrpc: '2.0',
    id: 10,
    method: 'tools/call',
    params: { name: 'explain_rule', arguments: { ruleId: 'py/nope' } },
  });
  const result = response.result as { isError?: boolean; content: Array<{ text: string }> };
  assert.equal(result.isError, true);
  assert.match(result.content[0]?.text ?? '', /Unknown rule/);
});

test('mcp: preview_fix reports no safe fixes without writing', async () => {
  const server = makeServer();
  const response = await call(server, {
    jsonrpc: '2.0',
    id: 11,
    method: 'tools/call',
    params: { name: 'preview_fix', arguments: { path: '.' } },
  });
  const content = (response.result as { content: Array<{ text: string }> }).content[0]?.text ?? '';
  assert.match(content, /No safe fixes available/);
});

test('mcp: list_rules returns the rule table', async () => {
  const server = makeServer();
  const response = await call(server, {
    jsonrpc: '2.0',
    id: 7,
    method: 'tools/call',
    params: { name: 'list_rules' },
  });
  const content = (response.result as { content: Array<{ text: string }> }).content[0]?.text ?? '';
  assert.match(content, /py\/phantom-import/);
  assert.match(content, /ts\/stub-function/);
});

test('mcp: a throwing scan becomes a tool error instead of crashing the server', async () => {
  const server = makeServer({
    scan: async () => {
      throw new Error('boom');
    },
  });
  const response = await call(server, {
    jsonrpc: '2.0',
    id: 10,
    method: 'tools/call',
    params: { name: 'scan_path', arguments: {} },
  });
  const result = response.result as { isError?: boolean; content: Array<{ text: string }> };
  assert.equal(result.isError, true);
  assert.match(result.content[0]?.text ?? '', /boom/);
});
