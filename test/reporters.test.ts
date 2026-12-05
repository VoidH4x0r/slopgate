import assert from 'node:assert/strict';
import test from 'node:test';
import { renderJson } from '../src/reporters/json.ts';
import { renderPretty } from '../src/reporters/pretty.ts';
import { renderSarif } from '../src/reporters/sarif.ts';
import type { Finding, ScanStats } from '../src/types.ts';

const stats: ScanStats = {
  files: 2,
  byLanguage: { python: 1, javascript: 0, typescript: 1, tsx: 0, go: 0, rust: 0 },
  skipped: 0,
  parseErrors: 0,
  durationMs: 12,
};

const findings: Finding[] = [
  {
    ruleId: 'py/phantom-import',
    message: '`numpy_v2` is imported but not declared',
    severity: 'error',
    confidence: 'high',
    file: 'app.py',
    start: { line: 4, column: 1 },
    end: { line: 4, column: 18 },
    snippet: 'import numpy_v2',
    evidence: ['manifests checked: pyproject.toml'],
    help: 'Add it to your manifest.',
  },
];

test('renderJson produces a stable machine-readable document', () => {
  const parsed = JSON.parse(
    renderJson({ findings, stats, version: '0.1.0', reportRoot: '.', suppressedByComment: 0, baselined: 0, hiddenByConfidence: 0 }),
  ) as {
    tool: string;
    findings: Array<{ fingerprint: string; ruleId: string }>;
    summary: { findings: number; bySeverity: { error: number } };
  };
  assert.equal(parsed.tool, 'slopgate');
  assert.equal(parsed.findings.length, 1);
  assert.equal(parsed.findings[0]?.ruleId, 'py/phantom-import');
  assert.equal(parsed.findings[0]?.fingerprint.length, 16);
  assert.equal(parsed.summary.bySeverity.error, 1);
});

test('renderSarif emits a valid SARIF 2.1.0 skeleton', () => {
  const parsed = JSON.parse(renderSarif(findings, '0.1.0')) as {
    version: string;
    runs: Array<{
      tool: { driver: { name: string; rules: Array<{ id: string }> } };
      results: Array<{ ruleId: string; level: string; locations: unknown[]; partialFingerprints: Record<string, string> }>;
    }>;
  };
  assert.equal(parsed.version, '2.1.0');
  assert.equal(parsed.runs[0]?.tool.driver.name, 'slopgate');
  assert.equal(parsed.runs[0]?.tool.driver.rules[0]?.id, 'py/phantom-import');
  assert.equal(parsed.runs[0]?.results[0]?.level, 'error');
  assert.equal(parsed.runs[0]?.results[0]?.locations.length, 1);
  assert.ok(parsed.runs[0]?.results[0]?.partialFingerprints.primaryLocationLineHash);
});

test('renderSarif includes metadata for cross-file duplicate rules', () => {
  const duplicate: Finding = {
    ...findings[0]!,
    ruleId: 'py/duplicate-block',
    severity: 'warning',
    confidence: 'medium',
  };
  const parsed = JSON.parse(renderSarif([duplicate], '0.1.0')) as {
    runs: Array<{
      tool: {
        driver: {
          rules: Array<{
            id: string;
            name: string;
            fullDescription: { text: string };
            properties: { tags: string[] };
          }>;
        };
      };
    }>;
  };
  const rule = parsed.runs[0]?.tool.driver.rules[0];
  assert.equal(rule?.id, 'py/duplicate-block');
  assert.equal(rule?.name, 'Duplicated function body');
  assert.match(rule?.fullDescription.text ?? '', /same normalized function/);
  assert.ok(rule?.properties.tags.includes('duplication'));
});

test('renderSarif percent-encodes artifact URIs', () => {
  const [finding] = findings;
  assert.ok(finding);
  const parsed = JSON.parse(renderSarif([{ ...finding, file: 'src/brand new#1.py' }], '0.1.0')) as {
    runs: Array<{
      results: Array<{ locations: Array<{ physicalLocation: { artifactLocation: { uri: string } } }> }>;
    }>;
  };
  assert.equal(
    parsed.runs[0]?.results[0]?.locations[0]?.physicalLocation.artifactLocation.uri,
    'src/brand%20new%231.py',
  );
});

test('renderPretty shows location, message and summary', () => {
  const output = renderPretty({
    findings,
    stats,
    suppressedByComment: 2,
    baselined: 1,
    hiddenByConfidence: 0,
    version: '0.1.0',
    color: false,
  });
  assert.ok(output.includes('app.py'));
  assert.ok(output.includes('4:1'));
  assert.ok(output.includes('numpy_v2'));
  assert.ok(output.includes('1 finding in 1 file'));
  assert.ok(output.includes('2 suppressed by comment'));
  assert.ok(output.includes('1 in baseline'));
});

test('renderPretty with quiet keeps the summary but drops findings', () => {
  const output = renderPretty({
    findings,
    stats,
    suppressedByComment: 0,
    baselined: 0,
    hiddenByConfidence: 0,
    version: '0.1.0',
    color: false,
    quiet: true,
  });
  assert.ok(output.includes('1 finding in 1 file'));
  assert.ok(!output.includes('numpy_v2'));
});

test('renderPretty reports a clean run', () => {
  const output = renderPretty({
    findings: [],
    stats,
    suppressedByComment: 0,
    baselined: 0,
    hiddenByConfidence: 0,
    version: '0.1.0',
    color: false,
  });
  assert.ok(output.includes('no findings'));
  assert.ok(output.includes('0 findings in 0 files'));
});

test('renderJson omits the help field when a finding has none', () => {
  const base = findings[0];
  assert.ok(base);
  const { help: _help, ...withoutHelp } = base;
  assert.equal(_help, 'Add it to your manifest.');
  const parsed = JSON.parse(
    renderJson({ findings: [withoutHelp], stats, version: '0.1.0', reportRoot: '.', suppressedByComment: 0, baselined: 0, hiddenByConfidence: 0 }),
  ) as { findings: Array<Record<string, unknown>> };
  assert.equal('help' in (parsed.findings[0] ?? {}), false);
});

test('renderSarif falls back to the finding when a rule has no metadata', () => {
  const base = findings[0];
  assert.ok(base);
  const unknown: Finding = { ...base, ruleId: 'py/not-a-rule', confidence: 'medium' };
  const parsed = JSON.parse(renderSarif([unknown], '0.1.0')) as {
    runs: Array<{
      tool: {
        driver: {
          rules: Array<{
            id: string;
            name: string;
            fullDescription: { text: string };
            properties: { confidence: string; tags: string[] };
          }>;
        };
      };
    }>;
  };
  const rule = parsed.runs[0]?.tool.driver.rules[0];
  assert.equal(rule?.id, 'py/not-a-rule');
  assert.equal(rule?.name, 'py/not-a-rule');
  assert.equal(rule?.fullDescription.text, '');
  assert.equal(rule?.properties.confidence, 'medium');
  assert.deepEqual(rule?.properties.tags, []);
});

test('renderPretty colourises when colour is on and names parse errors', () => {
  const info: Finding = {
    ...(findings[0] as Finding),
    severity: 'info',
    ruleId: 'py/stub-body',
    help: ' ',
  };
  const colour = renderPretty({
    findings: [info],
    stats: { ...stats, parseErrors: 2 },
    suppressedByComment: 0,
    baselined: 0,
    hiddenByConfidence: 0,
    version: '0.1.0',
    color: true,
  });
  assert.ok(colour.includes('\u001b[1m'));
  assert.ok(colour.includes('info'));
  assert.ok(colour.includes('2 file(s) had syntax errors'));
});

