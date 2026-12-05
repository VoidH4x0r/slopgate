import assert from 'node:assert/strict';
import test from 'node:test';
import { makeDeps, runRule, runRuleOnFile } from './helpers.ts';

test('py/phantom-import flags an import that is neither declared nor local', async () => {
  const drafts = await runRule('py/phantom-import', 'import numpy_extra\n', 'python');
  assert.equal(drafts.length, 1);
  assert.match(drafts[0]?.message ?? '', /numpy_extra/);
  assert.equal(drafts[0]?.confidence, undefined);
});

test('py/phantom-import stays quiet for stdlib, declared, local and optional imports', async () => {
  const source = [
    'import os',
    'import requests',
    'import mymodule',
    'from . import sibling',
    'try:',
    '    import ujson',
    'except ImportError:',
    '    ujson = None',
  ].join('\n');
  const deps = makeDeps({ pythonDeclared: ['requests'], pythonLocal: ['mymodule'] });
  const drafts = await runRule('py/phantom-import', source, 'python', deps);
  assert.deepEqual(drafts, []);
});

test('py/phantom-import understands import-name to distribution-name mappings', async () => {
  const source = [
    'import docx',
    'import grpc',
    'import git',
    'import pptx',
    'from google.protobuf import message',
  ].join('\n');
  const deps = makeDeps({
    pythonDeclared: ['python-docx', 'grpcio', 'gitpython', 'python-pptx', 'protobuf'],
  });
  const drafts = await runRule('py/phantom-import', source, 'python', deps);
  assert.deepEqual(drafts, []);
});

test('py/phantom-import maps usb to pyusb', async () => {
  const deps = makeDeps({ pythonDeclared: ['pyusb'] });
  const drafts = await runRule('py/phantom-import', 'import usb\n', 'python', deps);
  assert.deepEqual(drafts, []);
});

test('py/phantom-import does not map every google import to protobuf', async () => {
  const drafts = await runRule(
    'py/phantom-import',
    'from google.cloud import storage\n',
    'python',
    makeDeps({ pythonDeclared: ['protobuf'] }),
  );
  assert.equal(drafts.length, 1);
  assert.match(drafts[0]?.message ?? '', /google\.cloud/);
});

test('py/phantom-import ignores imports under sys.version_info guards', async () => {
  const source = [
    'import sys',
    'if sys.version_info[0] < 3:',
    '    import urllib2',
    '    from StringIO import StringIO',
  ].join('\n');
  assert.deepEqual(await runRule('py/phantom-import', source, 'python'), []);
});

test('py/phantom-import treats conftest.py as test infrastructure', async () => {
  const drafts = await runRuleOnFile(
    'py/phantom-import',
    'import pytest\n',
    'python',
    'tests/conftest.py',
  );
  assert.equal(drafts.length, 1);
  assert.equal(drafts[0]?.confidence, 'medium');
});

test('py/phantom-import ignores imports under a platform guard', async () => {
  const source = ['import sys', "if sys.platform == 'java':", '    from java.lang import System'].join('\n');
  assert.deepEqual(await runRule('py/phantom-import', source, 'python'), []);
});

test('py/phantom-import ignores ImportError text outside the handler type', async () => {
  const source = [
    'try:',
    '    import missing_dependency',
    'except Exception:',
    '    print("do not raise ImportError here")',
    '',
  ].join('\n');
  const drafts = await runRule('py/phantom-import', source, 'python', makeDeps({ pythonManifests: ['pyproject.toml'] }));
  assert.equal(drafts.length, 1);
});

test('py/phantom-import accepts ImportError anywhere in a tuple handler', async () => {
  for (const handler of ['except (ValueError, ImportError):', 'except (ImportError, ValueError):']) {
    const source = [
      'try:',
      '    import optional_dependency',
      handler,
      '    optional_dependency = None',
      '',
    ].join('\n');
    assert.deepEqual(
      await runRule(
        'py/phantom-import',
        source,
        'python',
        makeDeps({ pythonManifests: ['pyproject.toml'] }),
      ),
      [],
      handler,
    );
  }
});

test('py/phantom-import accepts a real ImportError optional import', async () => {
  const source = [
    'try:',
    '    import optional_dependency',
    'except ImportError:',
    '    optional_dependency = None',
    '',
  ].join('\n');
  const drafts = await runRule('py/phantom-import', source, 'python', makeDeps({ pythonManifests: ['pyproject.toml'] }));
  assert.deepEqual(drafts, []);
});

test('py/phantom-import ignores private C-extension modules and __main__', async () => {
  const source = ['import _socket', 'import _winapi', 'import __main__'].join('\n');
  assert.deepEqual(await runRule('py/phantom-import', source, 'python'), []);
});
