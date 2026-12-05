import type { AstNode } from '../../ast.ts';
import type { Rule, RuleDraft } from '../../types.ts';
import { assertAliases, hasAssertion } from './assertions.ts';
import {
  collapseWhitespace,
  descendantsOfType,
  endOf,
  isComment,
  snippetOf,
  startOf,
  truncate,
  walk,
} from '../helpers.ts';

/**
 * Test-shaped code: disabled tests, tests without assertions, helper
 * delegation, and assertions that cannot fail.
 */

function parameterName(node: AstNode | undefined): string | undefined {
  if (!node) return undefined;
  if (node.type === 'identifier') return node.text;
  const pattern = node.childForFieldName('pattern');
  if (pattern) return parameterName(pattern);
  const first = node.namedChildren.find((child) => child.type === 'identifier');
  return first?.text;
}

function firstParameterName(callback: AstNode): string | undefined {
  const params = callback.childForFieldName('parameters');
  if (!params) return undefined;
  if (params.type === 'identifier') return params.text;
  // A callback with several parameters is usually a table-driven test
  // (`(a, b) => add(a, b)`), not a framework context being delegated.
  if (params.namedChildren.length !== 1) return undefined;
  return parameterName(params.namedChildren[0]);
}

/**
 * Tape/TAP often delegates assertions to a local helper that receives `t`:
 * `test('x', (t) => { runSuite(t); t.end(); })`. The helper may assert, so
 * this is a medium-confidence "cannot verify" rather than a guaranteed no-op.
 */
function delegatedHelper(body: AstNode, callback: AstNode): string | undefined {
  const param = firstParameterName(callback);
  if (!param) return undefined;
  let helper: string | undefined;
  walk(body, (node) => {
    if (helper) return false;
    if (node.type !== 'call_expression') return true;
    const args = node.childForFieldName('arguments');
    if (!args?.namedChildren.some((arg) => arg.type === 'identifier' && arg.text === param)) {
      return true;
    }
    helper = collapseWhitespace(node.childForFieldName('function')?.text ?? '') || 'a helper';
    return false;
  });
  return helper;
}

const TEST_MODIFIERS = new Set([
  'only',
  'skip',
  'todo',
  'fixme',
  'concurrent',
  'sequential',
  'each',
  'for',
  'fails',
  'failing',
  'serial',
  'runIf',
  'skipIf',
]);

/**
 * `test(...)` / `it(...)` and their modifiers (`test.only`, `test.each(...)`).
 * The root segment alone is not enough: `test.valid.forEach(...)` inside
 * ESLint's rule tester is a data loop, not a test.
 */
function testModifiers(fn: AstNode): string[] {
  let node = fn;
  if (node.type === 'call_expression') node = node.childForFieldName('function') ?? node;
  const text = collapseWhitespace(node.text);
  return [...text.matchAll(/\.([A-Za-z_$][\w$]*)/g)].map((match) => match[1] ?? '');
}

function isTestCall(fn: AstNode): boolean {
  let node = fn;
  if (node.type === 'call_expression') node = node.childForFieldName('function') ?? node;
  const text = collapseWhitespace(node.text);
  const root = text.split(/[.(]/)[0] ?? '';
  if (root !== 'test' && root !== 'it') return false;
  return testModifiers(fn).every((name) => TEST_MODIFIERS.has(name));
}

/** Cypress/Playwright-style commands fail the test implicitly. */
function hasImplicitFrameworkAction(body: AstNode): boolean {
  let found = false;
  walk(body, (node) => {
    if (found) return false;
    if (node.type === 'call_expression') {
      const fn = collapseWhitespace(node.childForFieldName('function')?.text ?? '');
      if (/^(?:cy|page|browser)\./.test(fn)) {
        found = true;
        return false;
      }
    }
    return true;
  });
  return found;
}

/** Tests nested inside describe.skip/context.skip/suite.skip are disabled too. */
function callOptionsSkip(call: AstNode): boolean {
  const args = call.childForFieldName('arguments');
  return Boolean(
    args?.namedChildren.some(
      (child) =>
        child.type === 'object' &&
        /(?:^|[,{])\s*(?:(?:skip|fixme)\s*:\s*true\b|todo\s*:\s*(?:true\b|['"][^'"]+['"]))/.test(
          child.text,
        ),
    ),
  );
}

function insideSkippedDescribe(call: AstNode): boolean {
  let node = call.parent;
  while (node) {
    if (node.type === 'call_expression') {
      const fn = collapseWhitespace(node.childForFieldName('function')?.text ?? '');
      const root = fn.split(/[.(]/)[0] ?? '';
      const descriptors = /(?:^|\.)(?:describe|context|suite)(?:\.|$)/.test(fn);
      const xDescriptor = /(?:^|\.)x(?:describe|context|suite)(?:\.|$)/.test(fn);
      if (xDescriptor) return true;
      if (callOptionsSkip(node)) return true;
      if (
        (['describe', 'context', 'suite'].includes(root) || descriptors) &&
        testModifiers(node).some((name) => ['skip', 'todo', 'fixme'].includes(name))
      ) {
        return true;
      }
    }
    node = node.parent;
  }
  return false;
}

export const noopTest: Rule = {
  meta: {
    id: 'ts/noop-test',
    title: 'Test does not assert anything',
    summary: 'Finds `test()` / `it()` callbacks with an empty body or no assertion, so they pass regardless of the code.',
    severity: 'warning',
    confidence: 'high',
    languages: ['typescript', 'tsx'],
    tags: ['tests', 'theater'],
  },
  run(ctx) {
    if (ctx.language === 'python') return [];
    const drafts: RuleDraft[] = [];
    const aliases = assertAliases(ctx.root);

    for (const call of descendantsOfType(ctx.root, ['call_expression'])) {
      const fn = call.childForFieldName('function');
      if (!fn || !isTestCall(fn)) continue;
      if (insideSkippedDescribe(call) || callOptionsSkip(call)) continue;
      if (testModifiers(fn).some((name) => ['skip', 'todo', 'fixme'].includes(name))) continue;

      const args = call.childForFieldName('arguments');
      if (!args) continue;
      const callback = [...args.namedChildren]
        .reverse()
        .find((child) => child.type === 'arrow_function' || child.type === 'function_expression' || child.type === 'function');
      if (!callback) continue;
      const body = callback.childForFieldName('body');
      if (!body) continue;

      const label = args.namedChildren[0]?.type === 'string' ? truncate(args.namedChildren[0].text, 60) : undefined;
      const delegated = delegatedHelper(body, callback);
      const implicit = hasImplicitFrameworkAction(body);
      const contextParam = firstParameterName(callback);

      if (body.type !== 'statement_block') {
        if (!hasAssertion(body, aliases, contextParam)) {
          drafts.push({
            message: delegated
              ? 'test delegates its assertions to a helper'
              : implicit
                ? 'test has no explicit assertions'
                : 'test makes no assertions',
            start: startOf(call),
            end: endOf(body),
            snippet: snippetOf(ctx, call),
            confidence: 'medium',
            evidence: [
              `test: ${label ?? '(anonymous)'}`,
              ...(delegated
                ? [`first parameter is passed to \`${delegated}\`; the helper may assert`]
                : implicit
                  ? ['a Cypress/Playwright command can fail the test implicitly']
                  : ['the test body only calls code without checking a result']),
            ],
            help: 'Every test should be able to fail. Add an assertion that depends on the behaviour under test.',
          });
        }
        continue;
      }

      const statements = body.namedChildren.filter((child) => !isComment(child));

      if (statements.length === 0) {
        drafts.push({
          message: 'test has an empty body',
          start: startOf(call),
          end: endOf(body),
          snippet: snippetOf(ctx, call),
          evidence: [`test: ${label ?? '(anonymous)'}`],
          help: 'Add an assertion, or delete the test.',
        });
        continue;
      }
      if (!hasAssertion(body, aliases, contextParam)) {
        drafts.push({
          message: delegated
            ? 'test delegates its assertions to a helper'
            : implicit
              ? 'test has no explicit assertions'
              : 'test makes no assertions',
          start: startOf(call),
          end: endOf(body),
          snippet: snippetOf(ctx, call),
          confidence: 'medium',
          evidence: [
            `test: ${label ?? '(anonymous)'}`,
            `statements: ${statements.length}`,
            ...(delegated
              ? [`first parameter is passed to \`${delegated}\`; the helper may assert`]
              : implicit
                ? ['a Cypress/Playwright command can fail the test implicitly']
                : ['no expect() / assert() found']),
          ],
          help: 'Every test should be able to fail. Add an assertion that depends on the behaviour under test.',
        });
      }
    }
    return drafts;
  },
};

function stableTsOperand(node: AstNode | undefined): boolean {
  if (!node) return false;
  if (
    [
      'identifier',
      'number',
      'string',
      'true',
      'false',
      'null',
      'undefined',
      'this',
    ].includes(node.type)
  ) {
    return true;
  }
  if (node.type === 'parenthesized_expression') {
    return stableTsOperand(node.namedChildren[0]);
  }
  if (node.type === 'member_expression') {
    return stableTsOperand(node.childForFieldName('object') ?? node.namedChildren[0]);
  }
  if (node.type === 'subscript_expression') {
    return (
      stableTsOperand(node.childForFieldName('object') ?? node.namedChildren[0]) &&
      stableTsOperand(node.childForFieldName('index') ?? node.namedChildren[1])
    );
  }
  if (node.type === 'binary_expression' || node.type === 'unary_expression') {
    return node.namedChildren.every((child) => stableTsOperand(child));
  }
  return false;
}

export const tautologicalAssert: Rule = {
  meta: {
    id: 'ts/tautological-assert',
    title: 'Assertion compares a value to itself',
    summary: 'Finds `expect(true).toBe(true)`, `expect(x).toEqual(x)` and similar assertions that cannot fail.',
    severity: 'warning',
    confidence: 'high',
    languages: ['typescript', 'tsx'],
    tags: ['tests', 'theater'],
  },
  run(ctx) {
    if (ctx.language === 'python') return [];
    const drafts: RuleDraft[] = [];

    for (const call of descendantsOfType(ctx.root, ['call_expression'])) {
      const fn = call.childForFieldName('function');
      if (!fn || fn.type !== 'member_expression') continue;
      const property = fn.childForFieldName('property')?.text;
      if (!property) continue;
      const object = fn.childForFieldName('object');
      const args = call.childForFieldName('arguments');
      const actualNode = args?.namedChildren[0];
      const actual = actualNode?.text;

      let expectedNode: AstNode | undefined;
      if (object?.type === 'call_expression' && collapseWhitespace(object.childForFieldName('function')?.text ?? '') === 'expect') {
        expectedNode = object.childForFieldName('arguments')?.namedChildren[0];
      }
      const expected = expectedNode?.text;

      if (
        expected !== undefined &&
        ((property === 'toBeTruthy' && collapseWhitespace(expected) === 'true') ||
          (property === 'toBeFalsy' && collapseWhitespace(expected) === 'false'))
      ) {
        drafts.push({
          message: `assertion can never fail: \`${truncate(collapseWhitespace(call.text), 80)}\``,
          start: startOf(call),
          end: endOf(call),
          snippet: snippetOf(ctx, call),
          evidence: ['the expected literal is asserted through a boolean matcher'],
          help: 'Assert on the behaviour under test: a return value, a thrown error, or a call.',
        });
        continue;
      }
      if (actual === undefined) continue;

      const isSelf =
        expected !== undefined &&
        expected === actual &&
        stableTsOperand(expectedNode) &&
        stableTsOperand(actualNode) &&
        ['toBe', 'toEqual', 'toStrictEqual'].includes(property);
      const isTruthyTrue = property === 'toBeTruthy' && expected === 'true';

      if (!isSelf && !isTruthyTrue) continue;
      drafts.push({
        message: `assertion compares a value to itself: \`${truncate(collapseWhitespace(call.text), 80)}\``,
        start: startOf(call),
        end: endOf(call),
        snippet: snippetOf(ctx, call),
        evidence: ['expected and actual expressions are identical'],
        help: 'Assert on the behaviour under test: a return value, a thrown error, or a call.',
      });
    }
    return drafts;
  },
};
