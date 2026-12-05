import assert from 'node:assert/strict';
import { createMcpServer, type McpDeps } from '../src/mcp.ts';
import type { Config } from '../src/config.ts';
import type { ScanResult } from '../src/engine.ts';
import type { Finding } from '../src/types.ts';
import type { DiffSet } from '../src/diff.ts';

export function finding(overrides: Partial<Finding> = {}): Finding {
  return {
    ruleId: 'py/phantom-import',
    message: '`requests_v2` is imported but not declared',
    severity: 'error',
    confidence: 'high',
    file: 'app.py',
    start: { line: 4, column: 1 },
    end: { line: 4, column: 18 },
    snippet: 'import requests_v2',
    evidence: ['no Python dependency manifest found'],
    ...overrides,
  };
}

export const config: Config = {
  include: ['**/*.py'],
  exclude: [],
  ignoreModules: [],
  rules: {},
  confidence: 'high',
  failOn: 'high',
};

export function scanResult(findings: Finding[], files = 3): ScanResult {
  return {
    reportRoot: process.cwd(),
    findings,
    files: [],
    fixes: [],
    suppressedCount: 0,
    warnings: [],
    stats: {
      files,
      byLanguage:
        files === 0
          ? { python: 0, javascript: 0, typescript: 0, tsx: 0, go: 0, rust: 0 }
          : { python: 3, javascript: 0, typescript: 0, tsx: 0, go: 0, rust: 0 },
      skipped: files === 0 ? 1 : 0,
      parseErrors: 0,
      durationMs: 12,
    },
  };
}

export function makeServer(overrides: Partial<McpDeps> = {}) {
  const deps: McpDeps = {
    root: process.cwd(),
    version: '0.1.0',
    config,
    scan: async () => scanResult([finding()]),
    diff: async () => ({ lines: new Map(), full: new Set() }) as DiffSet,
    ...overrides,
  };
  return createMcpServer(deps);
}

export async function call(server: ReturnType<typeof makeServer>, request: unknown) {
  const response = await server.handle(JSON.stringify(request));
  assert.ok(response, 'expected a response');
  assert.ok(!Array.isArray(response), 'expected a single response');
  return response;
}
