import assert from 'node:assert/strict';
import test from 'node:test';
import { parseArgs } from '../src/cli/args.ts';

test('cli args: commands, `--` and the last positional argument', () => {
  assert.equal(parseArgs(['rules']).options.command, 'rules');
  assert.equal(parseArgs(['init']).options.command, 'init');
  assert.equal(parseArgs(['mcp']).options.command, 'mcp');
  assert.equal(parseArgs(['-h']).options.command, 'help');
  assert.equal(parseArgs(['-V']).options.command, 'version');

  const scan = parseArgs(['fixtures/demo']);
  assert.equal(scan.options.command, 'scan');
  assert.deepEqual(scan.options.paths, ['fixtures/demo']);

  const stopped = parseArgs(['--', '--not-a-flag', '-x']);
  assert.equal(stopped.error, undefined);
  assert.deepEqual(stopped.options.paths, ['--not-a-flag', '-x']);
});

test('cli args: boolean flags both ways', () => {
  const on = parseArgs(['--color', '--quiet', '--verbose', '--force', '--strict', '--fix']).options;
  assert.equal(on.color, true);
  assert.equal(on.quiet, true);
  assert.equal(on.verbose, true);
  assert.equal(on.force, true);
  assert.equal(on.strict, true);
  assert.equal(on.fix, true);

  assert.equal(parseArgs(['--no-color']).options.color, false);
  assert.equal(parseArgs(['--fix-dry-run']).options.fixDryRun, true);
});

test('cli args: value flags accept equals and space forms', () => {
  const equals = parseArgs([
    '--format=json',
    '--confidence=medium',
    '--fail-on=low',
    '--include=src/**',
    '--exclude=dist',
    '--rule=py/noop-test',
  ]).options;
  assert.equal(equals.format, 'json');
  assert.equal(equals.confidence, 'medium');
  assert.equal(equals.failOn, 'low');
  assert.deepEqual(equals.include, ['src/**']);
  assert.deepEqual(equals.exclude, ['dist']);
  assert.deepEqual(equals.rules, ['py/noop-test']);

  assert.equal(parseArgs(['--format', 'sarif']).options.format, 'sarif');
});

test('cli args: the optional value flags fall back to their defaults', () => {
  assert.equal(parseArgs(['--diff']).options.diff, 'HEAD');
  assert.equal(parseArgs(['--baseline']).options.baseline, '.slopgate-baseline.json');
  assert.equal(parseArgs(['--write-baseline']).options.writeBaseline, '.slopgate-baseline.json');
  assert.equal(parseArgs(['--diff=HEAD~2']).options.diff, 'HEAD~2');
});

test('cli args: bad flags report the reason', () => {
  assert.match(parseArgs(['--nope']).error ?? '', /unknown option: --nope/);
  assert.match(parseArgs(['--format', 'yaml']).error ?? '', /--format must be one of/);
  assert.match(parseArgs(['--confidence', 'certain']).error ?? '', /--confidence must be one of/);
  assert.match(parseArgs(['--fail-on', 'sometimes']).error ?? '', /--fail-on must be one of/);
  assert.match(parseArgs(['--include']).error ?? '', /option --include needs a value/);
  assert.match(parseArgs(['--exclude']).error ?? '', /option --exclude needs a value/);
  assert.match(parseArgs(['--rule']).error ?? '', /option --rule needs a value/);
  assert.match(parseArgs(['--baseline=']).error ?? '', /option --baseline needs a non-empty path/);
  assert.match(parseArgs(['--write-baseline=']).error ?? '', /needs a non-empty path/);
});

test('cli args: conflicting flags are rejected', () => {
  assert.match(
    parseArgs(['--fix', '--fix-dry-run']).error ?? '',
    /--fix and --fix-dry-run cannot be combined/,
  );
  assert.match(
    parseArgs(['--fix', '--write-baseline']).error ?? '',
    /--fix cannot be combined with --write-baseline/,
  );
  assert.equal(parseArgs([]).error, undefined);
});
