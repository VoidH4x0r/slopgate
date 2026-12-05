import type { AstNode } from '../../ast.ts';
import type { Rule, RuleContext, RuleDraft } from '../../types.ts';
import { statementDeletionEdits } from '../fixes.ts';
import {
  ancestorOfType,
  collapseWhitespace,
  descendantsOfType,
  endOf,
  hasCommentBetween,
  isComment,
  isTestPath,
  snippetOf,
  startOf,
  truncate,
} from '../helpers.ts';

/**
 * Function bodies: placeholder stubs, swallowed exceptions, constant branches
 * and statements after an exit.
 */

const TERMINATORS = new Set([
  'return_statement',
  'throw_statement',
  'break_statement',
  'continue_statement',
]);

function stubForm(body: AstNode): string | undefined {
  const statements = body.namedChildren.filter((child) => !isComment(child));
  if (statements.length === 0) return 'empty body';
  if (statements.length === 1 && statements[0]?.type === 'throw_statement') {
    if (/\b(?:not[\s_-]*(?:yet[\s_-]*)?implemented|unimplemented|todo)\b/i.test(statements[0].text)) {
      return 'throws "not implemented"';
    }
  }
  return undefined;
}

const NOOP_NAMES = /^(noop|no_?op|nop|ignore|identity|pass|doNothing|noopFn|noOpFn)$/i;

/** JSDoc that marks a deliberate abstract/no-op member. */
function hasAbstractDoc(ctx: RuleContext, node: AstNode): boolean {
  const start = node.startPosition.row + 1;
  for (let line = Math.max(1, start - 8); line < start; line += 1) {
    const text = ctx.lines[line - 1] ?? '';
    if (/@abstract|@virtual|@noop/i.test(text)) return true;
  }
  return false;
}

function declaredName(node: AstNode): string | undefined {
  const name = node.childForFieldName('name')?.text;
  return name;
}

export const stubFunction: Rule = {
  meta: {
    id: 'ts/stub-function',
    title: 'Function body is a placeholder',
    summary:
      'Finds exported functions and class methods whose body is empty or only throws "not implemented". Common when a model writes the signature and forgets the implementation.',
    severity: 'warning',
    confidence: 'high',
    languages: ['typescript', 'tsx'],
    tags: ['stubs', 'completeness'],
  },
  run(ctx) {
    if (ctx.language === 'python') return [];
    if (isTestPath(ctx.classificationFile)) return [];
    const drafts: RuleDraft[] = [];

    for (const node of descendantsOfType(ctx.root, ['function_declaration', 'method_definition'])) {
      if (ancestorOfType(node, ['ambient_declaration'])) continue;
      if (node.children.some((child) => child.type === 'abstract')) continue;
      // Methods in object literals are often deliberate no-op dispatch entries.
      if (node.parent?.type === 'object') continue;
      const name = declaredName(node);
      if (name === 'constructor') continue;
      if (name !== undefined && NOOP_NAMES.test(name)) continue;
      if (hasAbstractDoc(ctx, node)) continue;
      const body = node.childForFieldName('body');
      if (!body || body.type !== 'statement_block') continue;
      const form = stubForm(body);
      if (!form) continue;

      drafts.push({
        message: `\`${name ?? '(anonymous)'}\` has a placeholder body (${form})`,
        start: startOf(node),
        end: endOf(body),
        snippet: snippetOf(ctx, node),
        // An empty body is a weak signal in JavaScript: callbacks and dispatch
        // tables legitimately do nothing. A class method that throws
        // "not implemented" is also the standard way to declare an interface
        // member for subclasses, so only standalone functions keep high.
        confidence: form === 'empty body' || node.type === 'method_definition' ? 'medium' : 'high',
        evidence: [`body: ${form}`],
        help: 'Implement it, or throw an error with a message so callers fail loudly instead of silently doing nothing.',
      });
    }

    for (const node of descendantsOfType(ctx.root, ['arrow_function'])) {
      const body = node.childForFieldName('body');
      if (!body || body.type !== 'statement_block') continue;
      const form = stubForm(body);
      if (form !== 'throws "not implemented"') continue;
      drafts.push({
        message: 'arrow function has a placeholder body (throws "not implemented")',
        start: startOf(node),
        end: endOf(body),
        snippet: snippetOf(ctx, node),
        confidence: node.parent?.type === 'pair' ? 'medium' : 'high',
        evidence: [
          'body: throws "not implemented"',
          ...(node.parent?.type === 'pair' ? ['object-literal property: interface stubs often throw here'] : []),
        ],
        help: 'Implement it, or throw an error with a message so callers fail loudly.',
      });
    }
    return drafts;
  },
};

export const swallowedException: Rule = {
  meta: {
    id: 'ts/swallowed-exception',
    title: 'Exception is swallowed silently',
    summary:
      'Finds `catch {}` blocks that discard the error. Confidence is medium by default: empty catch is idiomatic in JavaScript for best-effort cleanup.',
    severity: 'warning',
    confidence: 'medium',
    languages: ['typescript', 'tsx'],
    tags: ['errors', 'reliability'],
  },
  run(ctx) {
    if (ctx.language === 'python') return [];
    if (isTestPath(ctx.classificationFile)) return [];
    const drafts: RuleDraft[] = [];

    for (const clause of descendantsOfType(ctx.root, ['catch_clause'])) {
      const body = clause.namedChildren.filter((child) => child.type === 'statement_block').pop();
      if (!body) continue;
      const statements = body.namedChildren.filter((child) => !isComment(child));
      if (statements.length > 0) continue;
      const commented = hasCommentBetween(ctx, clause.startPosition.row + 1, body.endPosition.row + 1);

      drafts.push({
        message: commented ? '`catch` swallows the error (a comment explains why)' : '`catch` swallows the error silently',
        start: startOf(clause),
        end: endOf(body),
        snippet: snippetOf(ctx, clause),
        confidence: 'medium',
        evidence: [
          `handler: ${truncate(collapseWhitespace(clause.text.split(/\r?\n/)[0] ?? ''), 100)}`,
          ...(commented ? ['a comment explains the suppression'] : []),
        ],
        help: 'Log it, rethrow it, or add a comment explaining why it is safe to ignore.',
      });
    }
    return drafts;
  },
};

export const deadBranch: Rule = {
  meta: {
    id: 'ts/dead-branch',
    title: 'Constant condition',
    summary: 'Finds `if (false)`, `while (false)` and `if (true)` branches that can never behave as written.',
    severity: 'warning',
    confidence: 'medium',
    languages: ['typescript', 'tsx'],
    tags: ['control-flow', 'dead-code'],
  },
  run(ctx) {
    if (ctx.language === 'python') return [];
    if (isTestPath(ctx.classificationFile)) return [];
    const drafts: RuleDraft[] = [];

    for (const node of descendantsOfType(ctx.root, ['if_statement', 'while_statement'])) {
      const condition = node.childForFieldName('condition');
      if (!condition) continue;
      let text = collapseWhitespace(condition.text);
      while (text.startsWith('(') && text.endsWith(')')) {
        text = text.slice(1, -1).trim();
      }
      const isFalse = text === 'false' || text === '0';
      const isTrue = text === 'true' || text === '1';
      if (!isFalse && !isTrue) continue;
      if (isTrue && node.type === 'while_statement') continue;

      // A nearby comment usually marks a deliberate disabled branch.
      const commented = hasCommentBetween(
        ctx,
        Math.max(1, node.startPosition.row),
        node.endPosition.row + 1,
      );

      drafts.push({
        message: isFalse
          ? `\`${node.type === 'while_statement' ? 'while' : 'if'} (${text})\` is dead code`
          : `\`if (${text})\` makes the else-branch unreachable`,
        start: startOf(node),
        end: endOf(condition),
        snippet: snippetOf(ctx, node),
        confidence: isFalse && !commented ? 'high' : 'medium',
        evidence: [
          `condition: ${text}`,
          ...(commented ? ['a nearby comment suggests this is a deliberate switch'] : []),
        ],
        help: 'Replace the constant with the flag or configuration value it is standing in for.',
      });
    }
    return drafts;
  },
};

/**
 * Function declarations and bare `var` statements are hoisted: they are usable
 * before a `return` even when written after it. Type aliases, interfaces and
 * `declare` statements are erased at compile time, so they have no runtime
 * position either. `let`/`const`, enums, classes and initialised `var`
 * statements execute at their position and remain genuinely dead.
 */
function isErasedOrHoisted(statement: AstNode): boolean {
  if (
    statement.type === 'function_declaration' ||
    statement.type === 'generator_function_declaration' ||
    statement.type === 'type_alias_declaration' ||
    statement.type === 'interface_declaration' ||
    statement.type === 'ambient_declaration'
  ) {
    return true;
  }
  if (statement.type !== 'variable_declaration') return false;
  const declarators = statement.namedChildren.filter((child) => child.type === 'variable_declarator');
  return declarators.length > 0 && declarators.every((declarator) => !declarator.childForFieldName('value'));
}

export const unreachable: Rule = {
  meta: {
    id: 'ts/unreachable',
    title: 'Statement after an unconditional exit',
    summary: 'Finds statements placed after `return`, `throw`, `break` or `continue` in the same block.',
    severity: 'error',
    confidence: 'high',
    languages: ['typescript', 'tsx'],
    tags: ['control-flow', 'dead-code'],
    fixable: true,
  },
  run(ctx) {
    if (ctx.language === 'python') return [];
    if (isTestPath(ctx.classificationFile)) return [];
    const drafts: RuleDraft[] = [];

    for (const block of descendantsOfType(ctx.root, ['statement_block'])) {
      const statements = block.namedChildren.filter((child) => !isComment(child));
      const index = statements.findIndex((statement) => TERMINATORS.has(statement.type));
      if (index === -1) continue;
      const terminator = statements[index];
      if (!terminator) continue;
      const trailing = statements
        .slice(index + 1)
        .filter((statement) => !isErasedOrHoisted(statement) && statement.type !== 'empty_statement');
      const firstUnreachable = trailing[0];
      if (!firstUnreachable) continue;
      const count = trailing.length;
      const keyword = terminator.type.replace('_statement', '');

      drafts.push({
        message: `code after \`${keyword}\` is unreachable`,
        start: startOf(firstUnreachable),
        end: endOf(firstUnreachable),
        snippet: snippetOf(ctx, firstUnreachable),
        evidence: [`${count} statement(s) follow the \`${keyword}\` at line ${terminator.startPosition.row + 1}`],
        help: 'Delete the unreachable code, or move it before the exit if it was meant to run.',
        fix: { edits: statementDeletionEdits(ctx.source, trailing) },
      });
    }

    for (const caseNode of descendantsOfType(ctx.root, ['switch_case', 'switch_default'])) {
      const statements = caseNode.namedChildren.filter((child) => !isComment(child));
      const index = statements.findIndex((statement) => TERMINATORS.has(statement.type));
      if (index === -1) continue;
      const terminator = statements[index];
      if (!terminator) continue;
      const trailing = statements.slice(index + 1).filter((statement) => !isErasedOrHoisted(statement));
      const firstUnreachable = trailing[0];
      if (!firstUnreachable) continue;
      const keyword = terminator.type.replace('_statement', '');
      drafts.push({
        message: `code after \`${keyword}\` is unreachable`,
        start: startOf(firstUnreachable),
        end: endOf(firstUnreachable),
        snippet: snippetOf(ctx, firstUnreachable),
        evidence: [`${trailing.length} statement(s) follow the \`${keyword}\` at line ${terminator.startPosition.row + 1}`],
        help: 'Delete the unreachable code, or move it before the exit if it was meant to run.',
        fix: { edits: statementDeletionEdits(ctx.source, trailing) },
      });
    }
    return drafts;
  },
};
