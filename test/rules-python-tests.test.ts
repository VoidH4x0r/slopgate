import assert from 'node:assert/strict';
import test from 'node:test';
import { runRule, runRuleOnFile } from './helpers.ts';

test('py/noop-test delegates to a local assert helper only on the last statement', async () => {
  const source = [
    'def run_suite(cases):',
    '    assert cases',
    '',
    'def compute():',
    '    return 1',
    '',
    'def test_delegates():',
    '    run_suite([])',
    '',
    'def test_helper_not_last():',
    '    run_suite([])',
    '    compute()',
    '',
    'def test_plain():',
    '    compute()',
  ].join('\n');
  const drafts = await runRuleOnFile('py/noop-test', source, 'python', 'test_app.py');
  assert.equal(drafts.length, 3);
  assert.equal(drafts.filter((draft) => draft.confidence === 'medium').length, 1);
  assert.equal(drafts.find((draft) => draft.confidence === 'medium')?.start.line, 7);
  assert.equal(drafts.filter((draft) => draft.confidence === 'high').length, 2);
});

test('py/noop-test caches helper checks and ignores unknown calls', async () => {
  const source = [
    'def run_suite(cases):',
    '    assert cases',
    '',
    'def compute():',
    '    return 1',
    '',
    'def test_a():',
    '    run_suite([])',
    '',
    'def test_b():',
    '    run_suite([])',
    '',
    'def test_c():',
    '    compute()',
    '',
    'def test_imported():',
    '    helper()',
  ].join('\n');
  const drafts = await runRuleOnFile('py/noop-test', source, 'python', 'test_app.py');
  assert.equal(drafts.length, 4);
  assert.equal(drafts.filter((draft) => draft.confidence === 'medium').length, 2);
  assert.equal(drafts.filter((draft) => draft.confidence === 'high').length, 2);
});

test('py/noop-test demotes camelCase test helpers with parameters', async () => {
  const drafts = await runRuleOnFile(
    'py/noop-test',
    'def testR(r):\n    print(r)\n',
    'python',
    'test/test_itertools.py',
  );
  assert.equal(drafts.length, 1);
  assert.equal(drafts[0]?.confidence, 'medium');
});

test('py/noop-test flags tests without assertions', async () => {
  const drafts = await runRuleOnFile('py/noop-test', 'def test_add():\n    add(1, 2)\n', 'python', 'tests/test_app.py');
  assert.equal(drafts.length, 1);
  assert.match(drafts[0]?.message ?? '', /makes no assertions/);
});

test('py/noop-test accepts pytest warning assertions', async () => {
  const warns = await runRuleOnFile(
    'py/noop-test',
    ['def test_warns():', '    with pytest.warns(UserWarning):', '        warnings.warn("x")'].join('\n'),
    'python',
    'tests/test_app.py',
  );
  assert.deepEqual(warns, []);
  const deprecated = await runRuleOnFile(
    'py/noop-test',
    ['def test_deprecated():', '    with pytest.deprecated_call():', '        old()'].join('\n'),
    'python',
    'tests/test_app.py',
  );
  assert.deepEqual(deprecated, []);
  const plainWarn = await runRuleOnFile(
    'py/noop-test',
    ['def test_only_warns():', '    warnings.warn("x")'].join('\n'),
    'python',
    'tests/test_app.py',
  );
  assert.equal(plainWarn.length, 1);
  assert.match(plainWarn[0]?.message ?? '', /makes no assertions/);
});

test('py/noop-test flags empty tests and accepts real assertions', async () => {
  const empty = await runRuleOnFile('py/noop-test', 'def test_add():\n    """later"""\n', 'python', 'tests/test_app.py');
  assert.equal(empty.length, 1);
  assert.match(empty[0]?.message ?? '', /empty body/);

  const real = await runRuleOnFile(
    'py/noop-test',
    'def test_add():\n    assert add(1, 2) == 3\n',
    'python',
    'tests/test_app.py',
  );
  assert.deepEqual(real, []);

  const mock = await runRuleOnFile(
    'py/noop-test',
    'def test_calls():\n    client.send.assert_called_once()\n',
    'python',
    'tests/test_app.py',
  );
  assert.deepEqual(mock, []);
});

test('py/noop-test ignores functions that are not tests', async () => {
  const drafts = await runRule('py/noop-test', 'def testing_helpers():\n    pass\n', 'python');
  assert.deepEqual(drafts, []);
});

test('py/noop-test only trusts real test modules or test classes', async () => {
  const moduleLevel = 'def test_helper():\n    go()\n';
  assert.deepEqual(await runRuleOnFile('py/noop-test', moduleLevel, 'python', 'support/tools.py'), []);
  assert.equal((await runRuleOnFile('py/noop-test', moduleLevel, 'python', 'tests/test_tools.py')).length, 1);

  const inClass = 'class TestThing:\n    def test_x(self):\n        go()\n';
  const drafts = await runRuleOnFile('py/noop-test', inClass, 'python', 'support/tools.py');
  assert.equal(drafts.length, 1);
  assert.equal(drafts[0]?.confidence, 'medium');
});

test('py/tautological-assert finds constant and self comparisons', async () => {
  assert.equal((await runRule('py/tautological-assert', 'assert True\n', 'python')).length, 1);
  assert.equal((await runRule('py/tautological-assert', 'assert 1 == 1\n', 'python')).length, 1);
  assert.equal((await runRule('py/tautological-assert', 'def f(x):\n    assert x == x\n', 'python')).length, 1);
});

test('py/tautological-assert accepts real assertions', async () => {
  assert.deepEqual(await runRule('py/tautological-assert', 'def f(x):\n    assert x > 0\n', 'python'), []);
  assert.deepEqual(await runRule('py/tautological-assert', 'def f(x):\n    assert x != x\n', 'python'), []);
  assert.deepEqual(await runRule('py/tautological-assert', 'assert False\n', 'python'), []);
  assert.deepEqual(
    await runRule('py/tautological-assert', 'def f():\n    assert parse("x") == parse("x")\n', 'python'),
    [],
  );
  assert.deepEqual(
    await runRule('py/tautological-assert', 'def f(x):\n    assert x > x\n', 'python'),
    [],
  );
});

test('py/noop-test skips pytest skip markers and pytest.skip calls', async () => {
  for (const source of [
    '@pytest.mark.skip(reason="later")\ndef test_later():\n    pass\n',
    'def test_later():\n    pytest.skip("later")\n',
  ]) {
    assert.deepEqual(await runRule('py/noop-test', source, 'python'), [], source);
  }
});

test('py/noop-test only skips unconditional pytest.skip calls', async () => {
  const conditional = [
    'def test_later():',
    '    if condition:',
    '        pytest.skip("later")',
    '',
  ].join('\n');
  assert.equal(
    (
      await runRuleOnFile(
        'py/noop-test',
        conditional,
        'python',
        'tests/test_later.py',
      )
    ).length,
    1,
  );
  const direct = ['def test_later():', '    pytest.skip("later")', ''].join('\n');
  assert.deepEqual(
    await runRuleOnFile('py/noop-test', direct, 'python', 'tests/test_later.py'),
    [],
  );
});

test('py/noop-test does not count assertions inside a nested function', async () => {
  const source = [
    'def test_outer():',
    '    def helper():',
    '        assert True',
    '    helper()',
    '',
  ].join('\n');
  const drafts = await runRuleOnFile('py/noop-test', source, 'python', 'tests/test_outer.py');
  assert.equal(drafts.length, 1);
  assert.equal(drafts[0]?.confidence, 'medium');
});

test('py/noop-test skips demo code under __main__ guards', async () => {
  const source = ['if __name__ == "__main__":', '    def test_demo():', '        run_demo()'].join('\n');
  assert.deepEqual(await runRuleOnFile('py/noop-test', source, 'python', 'tests/test_demo.py'), []);
});

test('py/noop-test lowers confidence when the test delegates to self helpers', async () => {
  const source = [
    'class TestThing:',
    '    def test_log(self):',
    '        self._test_log("log", 1)',
  ].join('\n');
  const drafts = await runRuleOnFile('py/noop-test', source, 'python', 'tests/test_thing.py');
  assert.equal(drafts.length, 1);
  assert.equal(drafts[0]?.confidence, 'medium');
});

test('py/noop-test skips marker decorators, doctests and suite factories', async () => {
  const sources = [
    '@pytest.mark.skipif(sys.platform == "win32", reason="posix only")\ndef test_win():\n    go()\n',
    '@pytest.mark.xfail(reason="known")\ndef test_known():\n    go()\n',
    '@unittest.skip("later")\ndef test_later():\n    go()\n',
    'def test_doc():\n    """>>> add(1, 1)\n    2\n    """\n',
    'def test_suite():\n    return DocTestSuite()\n',
    'def load_tests(loader, tests, pattern):\n    return tests\n',
  ];
  for (const source of sources) {
    assert.deepEqual(
      await runRuleOnFile('py/noop-test', source, 'python', 'tests/test_app.py'),
      [],
      source,
    );
  }
});

test('py/noop-test and py/tautological-assert ignore other languages', async () => {
  assert.deepEqual(
    await runRuleOnFile('py/noop-test', 'func TestX(t *testing.T) {\n}\n', 'go', 'app_test.go'),
    [],
  );
  assert.deepEqual(
    await runRuleOnFile('py/tautological-assert', 'assert True\n', 'go', 'app.go'),
    [],
  );
});

test('py/tautological-assert walks through every stable operand shape', async () => {
  const sources = [
    'assert (x) == (x)\n',
    'assert self.value == self.value\n',
    "assert cache['key'] == cache['key']\n",
    'assert 1 + 1 == 1 + 1\n',
    'assert -x == -x\n',
  ];
  for (const source of sources) {
    assert.equal((await runRule('py/tautological-assert', source, 'python')).length, 1, source);
  }
});

