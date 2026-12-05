import type { AstNode } from '../../ast.ts';
import type { Confidence, Rule, RuleDraft } from '../../types.ts';
import {
  ancestorOfType,
  collapseWhitespace,
  descendantsOfType,
  endOf,
  docstringOf,
  insideMainGuard,
  isStubFile,
  looksLikeTestModule,
  snippetOf,
  startOf,
  statementsOf,
  truncate,
  walk,
} from '../helpers.ts';

/**
 * Test-shaped code: tests without assertions, helper delegation, and
 * assertions that cannot fail.
 */

export function testFunctionName(fn: AstNode): string | undefined {
  const name = fn.childForFieldName('name')?.text;
  if (!name) return undefined;
  if (name.startsWith('test_') || /^test[A-Z0-9]/.test(name)) return name;
  return undefined;
}

const ASSERTION_CALLEE =
  /(^|\.)(assert\w*|raises|warns|warns_once|deprecated_call|expect|expects|should\w*|fail|check|verify|match_snapshot)$/;

function hasAssertion(body: AstNode): boolean {
  let found = false;
  walk(body, (node) => {
    if (found) return false;
    if (node !== body && (node.type === 'function_definition' || node.type === 'lambda')) return false;
    if (node.type === 'assert_statement') {
      found = true;
      return false;
    }
    if (node.type === 'call') {
      const fnText = collapseWhitespace(node.childForFieldName('function')?.text ?? '');
      const last = fnText.split('.').pop() ?? '';
      if (ASSERTION_CALLEE.test(last)) {
        found = true;
        return false;
      }
    }
    return true;
  });
  return found;
}

function bodyCallsSelf(body: AstNode): boolean {
  let found = false;
  walk(body, (node) => {
    if (found) return false;
    if (node.type === 'call') {
      const fnText = collapseWhitespace(node.childForFieldName('function')?.text ?? '');
      if (/^(self|cls)\./.test(fnText)) {
        found = true;
        return false;
      }
    }
    return true;
  });
  return found;
}

/** Lightweight name-to-node index; assertion checks happen on demand. */
function localFunctionDefinitions(functions: readonly AstNode[]): Map<string, AstNode> {
  const definitions = new Map<string, AstNode>();
  for (const fn of functions) {
    if (fn.parent?.type === 'class_definition') continue;
    const name = fn.childForFieldName('name')?.text;
    if (!name || testFunctionName(fn)) continue;
    definitions.set(name, fn);
  }
  return definitions;
}

/** Name of the bare local call in the test's last statement, if any. */
function lastLocalCallName(statements: readonly AstNode[]): string | undefined {
  const last = statements[statements.length - 1];
  if (!last) return undefined;
  const call =
    last.type === 'expression_statement' || last.type === 'return_statement'
      ? last.namedChildren[0]
      : undefined;
  if (call?.type !== 'call') return undefined;
  const name = collapseWhitespace(call.childForFieldName('function')?.text ?? '');
  return /^[A-Za-z_]\w*$/.test(name) ? name : undefined;
}

/**
 * Only check the helper the last statement actually calls. The definition map
 * is built on first hit and each helper's assertion result is cached, so a
 * test-heavy file does not run `hasAssertion` over every function.
 */
function delegatesToLocalHelper(
  statements: readonly AstNode[],
  definitions: () => ReadonlyMap<string, AstNode>,
  assertionCache: Map<string, boolean>,
): string | undefined {
  const name = lastLocalCallName(statements);
  if (!name) return undefined;
  const helper = definitions().get(name);
  if (!helper) return undefined;
  let asserts = assertionCache.get(name);
  if (asserts === undefined) {
    const body = helper.childForFieldName('body');
    asserts = body !== null && hasAssertion(body);
    assertionCache.set(name, asserts);
  }
  return asserts ? name : undefined;
}


export const noopTest: Rule = {
  meta: {
    id: 'py/noop-test',
    title: 'Test does not assert anything',
    summary:
      'Finds `test_*` functions whose body has no assertion, no `pytest.raises`, and no mock verification. They pass no matter what the code does.',
    severity: 'warning',
    confidence: 'high',
    languages: ['python'],
    tags: ['tests', 'theater'],
  },
  run(ctx) {
    if (ctx.language !== 'python') return [];
    if (isStubFile(ctx.classificationFile)) return [];
    const drafts: RuleDraft[] = [];
    // A test-dense file may have thousands of assertion-free tests. Reuse the
    // function list the rule already collected; build the name index once, and
    // only assert-check the helper actually called.
    const functions = descendantsOfType(ctx.root, ['function_definition']);
    let definitionIndex: Map<string, AstNode> | undefined;
    const definitions = (): Map<string, AstNode> => {
      definitionIndex ??= localFunctionDefinitions(functions);
      return definitionIndex;
    };
    const helperAssertions = new Map<string, boolean>();

    for (const fn of functions) {
      const name = testFunctionName(fn);
      if (!name) continue;
      if (insideMainGuard(fn)) continue;
      const inClass = ancestorOfType(fn, ['class_definition']) !== undefined;
      // `test_*` helpers exist in test-support tooling; only trust real test
      // modules, or methods of a test class.
      if (!looksLikeTestModule(ctx.classificationFile) && !inClass) continue;
      const body = fn.childForFieldName('body');
      if (!body) continue;
      const parent = fn.parent;
      const decoratorText =
        parent?.type === 'decorated_definition'
          ? parent.namedChildren
              .filter((child) => child.type === 'decorator')
              .map((child) => child.text)
              .join(' ')
          : '';
      if (/pytest\.mark\.(?:skip|skipif|xfail)|unittest\.skip/.test(decoratorText)) continue;
      const unconditionalSkip = statementsOf(body).some((statement) =>
        /^pytest\.(?:skip|xfail|importorskip)\s*\(/.test(statement.text.trim()),
      );
      if (unconditionalSkip) continue;
      const docstring = docstringOf(fn);
      // Doctest-style tests keep their expectations in the docstring.
      if (docstring?.includes('>>>')) continue;
      // `def test_suite(): return DocTestSuite()` is a suite factory.
      if (/TestSuite|load_tests/.test(body.text)) continue;
      const statements = statementsOf(body).filter(
        (statement) =>
          !(statement.type === 'expression_statement' && statement.namedChildren[0]?.type === 'string'),
      );
      if (statements.length === 0) {
        drafts.push({
          message: `test \`${name}\` has an empty body`,
          start: startOf(fn),
          end: endOf(body),
          snippet: snippetOf(ctx, fn),
          confidence: docstring === undefined ? 'high' : 'medium',
          evidence: [`test: ${name}`, 'body contains only a docstring or nothing'],
          help: 'Add an assertion, or delete the test.',
        });
        continue;
      }
      if (!hasAssertion(body)) {
        const delegatesToSelf = bodyCallsSelf(body);
        const delegatedTo = delegatesToLocalHelper(statements, definitions, helperAssertions);
        const parameters = fn.childForFieldName('parameters');
        const parameterCount = parameters
          ? parameters.namedChildren.filter(
              (child) =>
                child.type !== 'comment' &&
                !['*', '/'].includes(child.text.trim()),
            ).length
          : 0;
        const decorated = fn.parent?.type === 'decorated_definition';
        const decoratorText = decorated
          ? fn.parent?.namedChildren
              .filter((child) => child.type === 'decorator')
              .map((child) => child.text)
              .join(' ') ?? ''
          : '';
        const helperDecorator = /contextmanager|staticmethod|classmethod|lru_cache|cached_property/.test(decoratorText);
        // Module-level `test_*` functions that take several parameters, or that
        // are wrapped by a helper decorator, are usually functions *for* tests.
        // camelCase `testR(r)` is a helper convention too; pytest's own tests
        // use `test_` or test classes.
        const camelCase = !name.startsWith('test_');
        const likelyHelper =
          !inClass && (parameterCount >= 2 || helperDecorator || (camelCase && parameterCount >= 1));
        // unittest-style methods routinely delegate assertions to helpers.
        const confidence: Confidence =
          inClass || delegatesToSelf || delegatedTo !== undefined || likelyHelper ? 'medium' : 'high';
        drafts.push({
          message: `test \`${name}\` makes no assertions`,
          start: startOf(fn),
          end: endOf(body),
          snippet: snippetOf(ctx, fn),
          confidence,
          evidence: [
            `test: ${name}`,
            `statements: ${statements.length}`,
            'no assert / raises / mock assertion found',
            ...(delegatesToSelf ? ['the body calls a self.* helper, which may contain the assertions'] : []),
            ...(delegatedTo
              ? [`last statement calls \`${delegatedTo}\`, whose body contains an assertion`]
              : []),
            ...(inClass && !delegatesToSelf ? ['defined inside a test class, where helpers often hold the assertions'] : []),
            ...(likelyHelper ? ['takes several parameters or uses a helper decorator, so it may be a test helper'] : []),
          ],
          help: 'Every test should be able to fail. Add an assertion that depends on the behaviour under test.',
        });
      }
    }
    return drafts;
  },
};

export const tautologicalAssert: Rule = {
  meta: {
    id: 'py/tautological-assert',
    title: 'Assertion cannot fail',
    summary: 'Finds `assert True`, `assert 1`, and `x == x` comparisons: assertions that hold regardless of the code.',
    severity: 'warning',
    confidence: 'high',
    languages: ['python'],
    tags: ['tests', 'theater'],
  },
  run(ctx) {
    if (ctx.language !== 'python') return [];
    const drafts: RuleDraft[] = [];

    for (const node of descendantsOfType(ctx.root, ['assert_statement'])) {
      const expression = node.namedChildren[0];
      if (!expression) continue;
      const text = collapseWhitespace(expression.text);
      const literalNoop = text === 'True' || text === '1';
      const negativeComparison = /(?:!=| is not | not in )/.test(` ${text} `);
      const stableOperand = (operand: AstNode | undefined): boolean => {
        if (!operand) return false;
        if (
          ['identifier', 'integer', 'float', 'string', 'true', 'false', 'none'].includes(
            operand.type,
          )
        ) {
          return true;
        }
        if (operand.type === 'parenthesized_expression') {
          return stableOperand(operand.namedChildren[0]);
        }
        if (operand.type === 'attribute') {
          return stableOperand(operand.childForFieldName('object') ?? operand.namedChildren[0]);
        }
        if (operand.type === 'subscript') {
          return (
            stableOperand(operand.childForFieldName('value') ?? operand.namedChildren[0]) &&
            stableOperand(operand.childForFieldName('subscript') ?? operand.namedChildren[1])
          );
        }
        if (operand.type === 'binary_operator' || operand.type === 'boolean_operator') {
          return operand.namedChildren.every((child) => stableOperand(child));
        }
        if (operand.type === 'unary_operator') {
          return stableOperand(operand.namedChildren[0]);
        }
        return false;
      };
      const selfComparison =
        !negativeComparison &&
        expression.type === 'comparison_operator' &&
        expression.namedChildren.length === 2 &&
        expression.namedChildren[0]?.text === expression.namedChildren[1]?.text &&
        stableOperand(expression.namedChildren[0]) &&
        stableOperand(expression.namedChildren[1]) &&
        expression.text.includes('==');
      if (!literalNoop && !selfComparison) continue;

      drafts.push({
        message: `assertion can never fail: \`${truncate(text, 60)}\``,
        start: startOf(node),
        end: endOf(node),
        snippet: snippetOf(ctx, node),
        evidence: [`expression: ${truncate(text, 100)}`],
        help: 'Assert on the actual behaviour (a return value, a raised error, a call) instead of a constant.',
      });
    }
    return drafts;
  },
};
