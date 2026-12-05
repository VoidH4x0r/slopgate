import type { AstNode } from '../../ast.ts';
import type { CommentRange, Confidence, Rule, RuleContext, RuleDraft } from '../../types.ts';
import { testFunctionName } from './tests.ts';
import { statementDeletionEdits } from '../fixes.ts';
import {
  ancestorOfType,
  collapseWhitespace,
  descendantsOfType,
  endOf,
  hasCommentBetween,
  hasDocstring,
  insideCleanupFunction,
  isComment,
  isNoopModulePath,
  isStubFile,
  isTestPath,
  moduleDocstring,
  snippetOf,
  startOf,
  statementsOf,
  truncate,
} from '../helpers.ts';

/**
 * Function bodies: placeholder stubs, swallowed exceptions, constant branches
 * and statements after an exit.
 */

const TERMINATORS = new Set([
  'return_statement',
  'raise_statement',
  'break_statement',
  'continue_statement',
]);

function placeholderForm(block: AstNode): string | undefined {
  const statements = statementsOf(block);
  const afterDocstring =
    statements[0]?.type === 'expression_statement' &&
    statements[0].namedChildren[0]?.type === 'string'
      ? statements.slice(1)
      : statements;
  if (afterDocstring.length !== 1) return undefined;
  const only = afterDocstring[0];
  if (!only) return undefined;

  if (only.type === 'pass_statement') return 'pass';
  if (only.type === 'expression_statement') {
    const text = collapseWhitespace(only.text);
    if (text === '...') return '...';
    return undefined;
  }
  if (only.type === 'return_statement') {
    const text = collapseWhitespace(only.text);
    if (text === 'return' || text === 'return None') return text;
    return undefined;
  }
  if (only.type === 'raise_statement' && /NotImplementedError/.test(only.text)) {
    return 'raise NotImplementedError';
  }
  return undefined;
}

const NEVER_STUBS = new Set([
  '__init__',
  '__new__',
  '__post_init__',
  '__enter__',
  '__exit__',
  'setUp',
  'tearDown',
  'setUpClass',
  'tearDownClass',
]);

function isAbstractMember(fn: AstNode): boolean {
  const decorated = fn.parent;
  if (decorated && decorated.type === 'decorated_definition') {
    const decorators = decorated.namedChildren
      .filter((child) => child.type === 'decorator')
      .map((child) => child.text);
    if (decorators.some((text) => /abstractmethod|abstractproperty|overload|override/.test(text))) {
      return true;
    }
  }
  const cls = ancestorOfType(fn, ['class_definition']);
  if (cls) {
    const bases = cls.childForFieldName('superclasses')?.text ?? '';
    if (/Protocol|ABC|ABCMeta/.test(bases)) return true;
  }
  const ifNode = ancestorOfType(fn, ['if_statement']);
  if (ifNode) {
    const condition = ifNode.childForFieldName('condition')?.text ?? '';
    if (condition.includes('TYPE_CHECKING')) return true;
  }
  return false;
}

function insideAbstractMethod(node: AstNode): boolean {
  const fn = ancestorOfType(node, ['function_definition']);
  if (!fn) return false;
  const parent = fn.parent;
  if (parent && parent.type === 'decorated_definition') {
    return parent.namedChildren.some((child) => child.type === 'decorator' && /abstractmethod/.test(child.text));
  }
  return false;
}

/** Platform/version guards make the import conditional on the host. */

export const stubBody: Rule = {
  meta: {
    id: 'py/stub-body',
    title: 'Function body is a placeholder',
    summary:
      'Finds functions whose entire body is `pass`, `...`, `return None` or `raise NotImplementedError`, outside of abstract/Protocol declarations.',
    severity: 'warning',
    confidence: 'high',
    languages: ['python'],
    tags: ['stubs', 'completeness'],
  },
  run(ctx) {
    if (ctx.language !== 'python') return [];
    if (isTestPath(ctx.classificationFile)) return [];
    // Type stubs and deliberate no-op shims are made of `pass`/`...`.
    if (isStubFile(ctx.classificationFile) || isNoopModulePath(ctx.classificationFile) || isDocumentedNoopDirectory(ctx)) return [];
    const drafts: RuleDraft[] = [];

    for (const fn of descendantsOfType(ctx.root, ['function_definition'])) {
      const name = fn.childForFieldName('name')?.text;
      if (!name) continue;
      if (testFunctionName(fn)) continue;
      if (NEVER_STUBS.has(name)) continue;
      if (name.startsWith('__') && name.endsWith('__')) continue;
      const body = fn.childForFieldName('body');
      if (!body) continue;
      if (isAbstractMember(fn)) continue;
      const form = placeholderForm(body);
      if (!form) continue;

      const moduleLevel =
        fn.parent?.type === 'module' ||
        (fn.parent?.type === 'decorated_definition' && fn.parent.parent?.type === 'module');
      const documented = hasDocstring(fn);
      const publicName = !name.startsWith('_');
      let confidence: Confidence = 'medium';
      if (moduleLevel && publicName && !documented && (form === 'pass' || form === '...')) {
        confidence = 'high';
      } else if (form === 'return' || form === 'return None') {
        confidence = 'low';
      }

      drafts.push({
        message: `function \`${name}\` is a stub (body is \`${form}\`)`,
        start: startOf(fn),
        end: endOf(body),
        snippet: snippetOf(ctx, fn),
        confidence,
        evidence: [
          `function: ${name}`,
          `body: ${form}`,
          ...(documented ? ['the function has a docstring, which suggests a documented interface'] : []),
          ...(moduleLevel ? [] : ['defined inside a class or another function']),
        ],
        help:
          form === 'raise NotImplementedError'
            ? 'If this is intentional, make sure callers handle the error; otherwise implement it.'
            : 'Implement it, or raise NotImplementedError with a message so callers fail loudly instead of silently returning None.',
      });
    }
    return drafts;
  },
};

/** A comment that explains why a failure is safe to ignore. */
const FAILURE_WORDS = /error|fail|throw|exception|invalid|log|raise/i;
const INTENT_WORDS = /ignor\w*|abort|skip|safe|accept|fallback|best effort|tolerate|\bok\b|fine/i;
const STRONG_EXPLANATION =
  /harmless|benign|intentional|by design|safe to ignore|expected (?:error|failure|exception|behaviou?r)/i;
/** Comments that describe future work, not why an error is safe to ignore. */
const NOISE_COMMENT =
  /\b(TODO|FIXME|XXX|HACK)\b|\b(later|next (sprint|release|iteration)|someday|eventually)\b/i;

function isExplanationText(text: string): boolean {
  return STRONG_EXPLANATION.test(text) || (FAILURE_WORDS.test(text) && INTENT_WORDS.test(text));
}

function overlaps(comment: CommentRange, fromLine: number, toLine: number): boolean {
  return comment.startLine <= toLine && comment.endLine >= fromLine;
}

/** A comment is standalone when only whitespace precedes its marker. */
function isStandaloneComment(ctx: RuleContext, comment: CommentRange): boolean {
  const line = ctx.lines[comment.startLine - 1] ?? '';
  return line.slice(0, Math.max(0, comment.startColumn - 1)).trim().length === 0;
}

function commentText(ctx: RuleContext, comment: CommentRange): string {
  return ctx.lines.slice(comment.startLine - 1, comment.endLine).join(' ');
}

function explanationCommentBetween(ctx: RuleContext, fromLine: number, toLine: number): boolean {
  return ctx.comments.some(
    (comment) =>
      overlaps(comment, fromLine, toLine) &&
      isStandaloneComment(ctx, comment) &&
      isExplanationText(commentText(ctx, comment)),
  );
}

function supportingCommentBetween(
  ctx: RuleContext,
  fromLine: number,
  toLine: number,
  handlerStartLine: number,
): boolean {
  return ctx.comments.some((comment) => {
    if (!overlaps(comment, fromLine, toLine)) return false;
    const positioned = isStandaloneComment(ctx, comment) || comment.startLine >= handlerStartLine;
    if (!positioned) return false;
    const text = commentText(ctx, comment);
    // A stated explanation wins over future-work wording: "the caller retries
    // later, so we ignore this error" is an explanation, not a TODO.
    if (isExplanationText(text)) return true;
    return !NOISE_COMMENT.test(text);
  });
}

const NOOP_DIR_PREFIX = /^(dummy|noop|no_op|no-op)[-_]/;
const NOOP_MODULE_DOC =
  /dummy implementation|deliberate(?:ly)? no-?op|single-threaded|faux implementation|stand-?in|shim module/i;

/** A prefixed directory is only a shim when its module docstring says so. */
function isDocumentedNoopDirectory(ctx: RuleContext): boolean {
  const dirs = ctx.classificationFile.toLowerCase().split('/').slice(0, -1);
  if (!dirs.some((dir) => NOOP_DIR_PREFIX.test(dir))) return false;
  return NOOP_MODULE_DOC.test(moduleDocstring(ctx.root) ?? '');
}

/** Broad even when the expression is a tuple containing a catch-all type. */
function isBroadExceptionType(text: string): boolean {
  if (/^\(?\s*(Exception|BaseException)\s*,?\s*\)?$/.test(text)) return true;
  if (text.startsWith('(') && text.endsWith(')')) {
    const parts = text
      .slice(1, -1)
      .split(',')
      .map((part) => collapseWhitespace(part))
      .filter((part) => part.length > 0);
    return parts.some((part) => part === 'Exception' || part === 'BaseException');
  }
  return false;
}

export const swallowedException: Rule = {
  meta: {
    id: 'py/swallowed-exception',
    title: 'Exception is swallowed silently',
    summary: 'Finds `except` handlers whose whole body is `pass` or `...`, so failures disappear without a trace.',
    severity: 'warning',
    confidence: 'high',
    languages: ['python'],
    tags: ['errors', 'reliability'],
  },
  run(ctx) {
    if (ctx.language !== 'python') return [];
    if (isTestPath(ctx.classificationFile)) return [];
    const drafts: RuleDraft[] = [];

    for (const tryNode of descendantsOfType(ctx.root, ['try_statement'])) {
      // `try: ... except X: pass else: fail()` is an assertion idiom, not a bug.
      if (tryNode.namedChildren.some((child) => child.type === 'else_clause')) continue;
      const tryBody = tryNode.namedChildren.find((child) => child.type === 'block');
      // A comment immediately above `try` often explains the failure policy.
      const aboveStart = Math.max(1, tryNode.startPosition.row);
      const above = explanationCommentBetween(ctx, aboveStart, tryNode.startPosition.row + 1);
      /** 0-based end row of the previous region, or -1 when there is no try body. */
      let previousEndRow = tryBody ? tryBody.endPosition.row : -1;
      for (const clause of tryNode.namedChildren) {
        if (clause.type !== 'except_clause' && clause.type !== 'except_group_clause') continue;
        const body = clause.namedChildren.filter((child) => child.type === 'block').pop();
        if (!body) continue;
        // Comments between the try body (or the previous handler) and this
        // handler can explain this handler; comments inside the try body
        // cannot. Advance the cursor for every handler, silent or not.
        const handlerEndRow = body.endPosition.row;
        const betweenStart = previousEndRow >= 0 ? previousEndRow + 2 : clause.startPosition.row + 1;
        previousEndRow = handlerEndRow;
        const statements = statementsOf(body);
        const silent =
          statements.length === 0 ||
          (statements.length === 1 &&
            (statements[0]?.type === 'pass_statement' ||
              (statements[0]?.type === 'expression_statement' &&
                collapseWhitespace(statements[0].text) === '...')));
        if (!silent) continue;

        const typeText = clause.namedChildren
          .filter((child) => child.type !== 'block' && !isComment(child))
          .map((child) => collapseWhitespace(child.text))
          .join(' ')
          .trim();
        // Optional-dependency idiom: swallowing a missing import is the point.
        if (/ImportError|ModuleNotFoundError/.test(typeText)) continue;

        const commented =
          above ||
          supportingCommentBetween(ctx, betweenStart, handlerEndRow + 1, clause.startPosition.row + 1);
        // `except Exception as error:` binds the exception; the binding name
        // says nothing about the caught type.
        const baseType = typeText.replace(/\s+as\s+\S+$/, '').trim();
        const bare = typeText.length === 0;
        const broad = bare || isBroadExceptionType(baseType);
        const cleanup = insideCleanupFunction(clause);
        const confidence: Confidence = broad && !commented && !cleanup ? 'high' : 'medium';

        drafts.push({
          message: commented
            ? '`except` swallows the error (a comment explains why)'
            : broad
              ? '`except` swallows the error silently'
              : '`except` swallows a specific error type silently',
          start: startOf(clause),
          end: endOf(body),
          snippet: snippetOf(ctx, clause),
          confidence,
          evidence: [
            `handler: ${truncate(collapseWhitespace(clause.text.split(/\r?\n/)[0] ?? ''), 100)}`,
            ...(bare ? ['bare except: catches every exception, including KeyboardInterrupt'] : []),
            ...(cleanup ? ['inside a cleanup/finaliser function, where this is often intentional'] : []),
            ...(commented ? ['a comment explains the suppression'] : []),
          ],
          help: 'Log it, re-raise it, or narrow the exception type and add a comment explaining why it is safe to ignore.',
        });
      }
    }
    return drafts;
  },
};

export const deadBranch: Rule = {
  meta: {
    id: 'py/dead-branch',
    title: 'Constant condition',
    summary: 'Finds `if False:`, `if 0:`, `while False:` and `if True:` branches that can never behave as written.',
    severity: 'warning',
    confidence: 'medium',
    languages: ['python'],
    tags: ['control-flow', 'dead-code'],
  },
  run(ctx) {
    if (ctx.language !== 'python') return [];
    if (isTestPath(ctx.classificationFile)) return [];
    const drafts: RuleDraft[] = [];

    for (const node of descendantsOfType(ctx.root, ['if_statement', 'while_statement', 'elif_clause'])) {
      if (insideAbstractMethod(node)) continue;
      const condition = node.childForFieldName('condition');
      if (!condition) continue;
      const text = collapseWhitespace(condition.text).replace(/^\((.*)\)$/, '$1');
      const isDeadFalse = text === 'False' || text === '0' || text === 'None';
      // `while True:` is a legitimate event loop; `if True:` is not.
      const isDeadTrue = text === 'True' || text === '1';
      if (!isDeadFalse && !isDeadTrue) continue;
      if (isDeadTrue && node.type === 'while_statement') continue;

      // `if False:` around imports is the type-checking idiom:
      //   if False:  # or if TYPE_CHECKING:
      //       from foo import Bar
      const block = node.childForFieldName('consequence');
      const statements = block ? statementsOf(block) : [];
      const onlyImports =
        statements.length > 0 &&
        statements.every(
          (statement) => statement.type === 'import_statement' || statement.type === 'import_from_statement',
        );
      if (isDeadFalse && onlyImports) continue;

      const commented = hasCommentBetween(
        ctx,
        Math.max(1, node.startPosition.row),
        node.endPosition.row + 1,
      );

      drafts.push({
        message: isDeadFalse
          ? `\`${node.type === 'while_statement' ? 'while' : 'if'} ${text}:\` is dead code`
          : `\`if ${text}:\` makes the else-branch unreachable`,
        start: startOf(node),
        end: endOf(condition),
        snippet: snippetOf(ctx, node),
        confidence: isDeadFalse && !commented ? 'high' : 'medium',
        evidence: [`condition: ${text}`, ...(commented ? ['a nearby comment suggests this is a deliberate switch'] : [])],
        help: 'Replace the constant with the flag or configuration value it is standing in for.',
      });
    }
    return drafts;
  },
};

export const unreachable: Rule = {
  meta: {
    id: 'py/unreachable',
    title: 'Statement after an unconditional exit',
    summary: 'Finds statements placed after `return`, `raise`, `break` or `continue` in the same block.',
    severity: 'error',
    confidence: 'high',
    languages: ['python'],
    tags: ['control-flow', 'dead-code'],
    fixable: true,
  },
  run(ctx) {
    if (ctx.language !== 'python') return [];
    if (isTestPath(ctx.classificationFile)) return [];
    const drafts: RuleDraft[] = [];
    const seen = new Set<AstNode>();

    for (const block of descendantsOfType(ctx.root, ['block'])) {
      const statements = statementsOf(block);
      const index = statements.findIndex((statement) => TERMINATORS.has(statement.type));
      if (index === -1) continue;
      const firstUnreachable = statements[index + 1];
      if (!firstUnreachable || seen.has(firstUnreachable)) continue;
      seen.add(firstUnreachable);
      const terminator = statements[index];
      if (!terminator) continue;
      const trailing = statements.slice(index + 1);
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
    return drafts;
  },
};
