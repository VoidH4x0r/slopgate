import type { AstNode } from '../../ast.ts';
import { sourceString, stringLiteralValue } from './imports.ts';
import { ancestorOfType, collapseWhitespace, descendantsOfType, walk } from '../helpers.ts';

/**
 * Recognising `node:assert` usage: the aliases an import creates, which calls
 * are assertions, and whether a function body asserts anything.
 */

const NODE_ASSERT_SPECIFIERS = new Set([
  'node:assert',
  'node:assert/strict',
  'assert',
  'assert/strict',
]);

function addAssertBinding(aliases: Set<string>, part: string): void {
  const colon = /^\s*([A-Za-z_$][\w$]*)\s*:\s*([A-Za-z_$][\w$]*)/.exec(part);
  if (colon?.[2]) {
    aliases.add(colon[2]);
    return;
  }
  const match = /^\s*(?:type\s+)?([A-Za-z_$][\w$]*)(?:\s+as\s+([A-Za-z_$][\w$]*))?\s*$/.exec(part);
  if (match?.[1]) aliases.add(match[2] ?? match[1]);
}

/** Local names bound to `node:assert` / `node:assert/strict`. */
export function assertAliases(root: AstNode): Set<string> {
  const aliases = new Set<string>();
  for (const node of descendantsOfType(root, ['import_statement'])) {
    const specifier = sourceString(node);
    if (!specifier || !NODE_ASSERT_SPECIFIERS.has(specifier)) continue;
    const text = node.text;
    const namespace = /import\s+\*\s+as\s+([A-Za-z_$][\w$]*)/.exec(text);
    if (namespace?.[1]) aliases.add(namespace[1]);
    const defaultImport = /import\s+([A-Za-z_$][\w$]*)\s*(?:,|from)/.exec(text);
    if (defaultImport?.[1]) aliases.add(defaultImport[1]);
    const named = /\{([^}]*)\}/.exec(text);
    if (named?.[1]) {
      for (const part of named[1].split(',')) addAssertBinding(aliases, part);
    }
  }

  for (const call of descendantsOfType(root, ['call_expression'])) {
    const fn = call.childForFieldName('function');
    if (!fn || collapseWhitespace(fn.text) !== 'require') continue;
    const args = call.childForFieldName('arguments');
    const specifier = stringLiteralValue(args?.namedChildren[0]);
    if (!specifier || !NODE_ASSERT_SPECIFIERS.has(specifier)) continue;
    const declarator = ancestorOfType(call, ['variable_declarator']);
    const name = declarator?.childForFieldName('name')?.text;
    if (!name) continue;
    if (/^[A-Za-z_$][\w$]*$/.test(name)) {
      aliases.add(name);
    } else {
      const pattern = /\{([^}]*)\}/.exec(name);
      if (pattern?.[1]) {
        for (const part of pattern[1].split(',')) addAssertBinding(aliases, part);
      }
    }
  }
  return aliases;
}

const T_ASSERTION_MEMBERS = new Set([
  'ok',
  'is',
  'not',
  'same',
  'throws',
  'rejects',
  'match',
  'snapshot',
  'pass',
  'fail',
  'assert',
  // Tape / TAP. The `t.` prefix is required, so these cannot match arbitrary
  // `.equal` calls from other libraries.
  'equal',
  'equals',
  'notEqual',
  'deepEqual',
  'notDeepEqual',
  'looseEqual',
  'notLooseEqual',
  'deepLooseEqual',
  'notDeepLooseEqual',
  'strictEqual',
  'notStrictEqual',
  'error',
  'notOk',
  'doesNotThrow',
  'notMatch',
  'doesNotMatch',
  'notSame',
  'assertion',
  'test',
  'run',
  'teardown',
]);

/**
 * Test whether a call is an assertion. The full callee path matters:
 * `assert.strictEqual` ends in `strictEqual`, which the old last-segment
 * regex missed, so node:assert-based tests were reported as assertion-free.
 */
function isAssertionCallee(
  text: string,
  aliases: ReadonlySet<string>,
  contextParam?: string,
): boolean {
  if (text.length === 0) return false;
  // Renamed imports: nodeAssert.strictEqual, strictAssert.equal, eq(...).
  const root = text.split(/[.(]/)[0] ?? '';
  if (aliases.has(root)) return true;
  // node:assert and node:assert/strict: assert(...) plus every method.
  if (text === 'assert' || text.startsWith('assert.')) return true;
  // Bare helpers such as assertEqual/assertNotNull/assertTruthy.
  if (/^assert[A-Z][A-Za-z0-9_$]*$/.test(text)) return true;
  // Jest/Vitest/Chai: expect(x).toBe(y), expect(x).not.toEqual(y), expect.soft(...)
  if (text === 'expect' || text === 'expectTypeOf') return true;
  if (text.startsWith('expect(') || text.startsWith('expect.') || text.startsWith('expectTypeOf(')) {
    return true;
  }
  if (text === 'should' || text.startsWith('should.') || text.startsWith('should(')) return true;
  if (text.startsWith('chai.')) return true;
  // Tape/TAP callback parameter may be named tt/st/myself, not just t.
  if (contextParam && text.startsWith(`${contextParam}.assert.`)) return true;
  if (contextParam && text.startsWith(`${contextParam}.`)) {
    return T_ASSERTION_MEMBERS.has(text.slice(contextParam.length + 1));
  }
  // node:test context: t.ok, t.is, t.throws, t.assert.strictEqual, ...
  if (/^t\.assert(\.[A-Za-z_$][\w$]*)*$/.test(text)) return true;
  if (/^t\.[A-Za-z_$][\w$]*$/.test(text)) {
    const member = text.slice(2);
    return T_ASSERTION_MEMBERS.has(member);
  }
  return false;
}

export function hasAssertion(
  body: AstNode,
  aliases: ReadonlySet<string>,
  contextParam?: string,
): boolean {
  let found = false;
  walk(body, (node) => {
    if (found) return false;
    if (node.type === 'call_expression') {
      const fn = node.childForFieldName('function') ?? node.namedChildren[0];
      const text = collapseWhitespace(fn?.text ?? '');
      if (isAssertionCallee(text, aliases, contextParam)) {
        found = true;
        return false;
      }
    }
    return true;
  });
  return found;
}
