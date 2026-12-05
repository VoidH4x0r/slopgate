import type { AstNode } from '../../ast.ts';
import type { Rule, RuleContext, RuleDraft } from '../../types.ts';
import { normalizePythonName } from '../../deps/python.ts';
import {
  DISTRIBUTION_ALIASES,
  IMPLICIT_MODULES,
  IMPORT_TO_DISTRIBUTION,
  NAMESPACE_PREFIXES,
  PYTHON_STDLIB,
} from '../../data/python-stdlib.ts';
import {
  ancestorOfType,
  collapseWhitespace,
  descendantsOfType,
  endOf,
  isComment,
  isTestPath,
  snippetOf,
  startOf,
  truncate,
} from '../helpers.ts';

/**
 * Python import resolution for `py/phantom-import`: which modules an import
 * names, whether the import is optional or guarded, and whether a dependency
 * manifest or lockfile declares it.
 */

function pythonImports(root: AstNode): Array<{ node: AstNode; module: string; root: string }> {
  const imports: Array<{ node: AstNode; module: string; root: string }> = [];
  for (const node of descendantsOfType(root, ['import_statement', 'import_from_statement'])) {
    if (node.type === 'import_statement') {
      for (const child of node.namedChildren) {
        if (isComment(child)) continue;
        const target = child.type === 'aliased_import' ? child.childForFieldName('name') : child;
        const full = collapseWhitespace(target?.text ?? '');
        const first = full.split('.')[0];
        if (first) imports.push({ node, module: full, root: first });
      }
      continue;
    }
    // `from .x import y` and `from . import y` are local by construction.
    if (node.namedChildren.some((child) => child.type === 'relative_import')) continue;
    const moduleNode = node.namedChildren.find((child) => child.type === 'dotted_name');
    const full = collapseWhitespace(moduleNode?.text ?? '');
    const first = full.split('.')[0];
    if (first) imports.push({ node, module: full, root: first });
  }
  return imports;
}

/** `try: import ujson except ImportError: ...` is an optional dependency. */
function isOptionalImport(node: AstNode): boolean {
  const tryNode = ancestorOfType(node, ['try_statement']);
  if (!tryNode) return false;
  const body = tryNode.childForFieldName('body');
  if (!body || node.startIndex < body.startIndex || node.startIndex >= body.endIndex) return false;
  return descendantsOfType(tryNode, ['except_clause', 'except_group_clause']).some((clause) => {
    const head = (clause.text.split(':')[0] ?? '').replace(/\s+as\s+\w+\s*$/, '').trim();
    return /^except\*?(?:\s+)?[\s\S]*?\b(?:ImportError|ModuleNotFoundError)\b/.test(head);
  });
}

const DISTRIBUTION_PREFIXES = Object.keys(IMPORT_TO_DISTRIBUTION).sort(
  (a, b) => b.length - a.length,
);

/** Longest dotted import prefix that has an explicit distribution mapping. */
function distributionFor(module: string): string | undefined {
  for (const prefix of DISTRIBUTION_PREFIXES) {
    if (module === prefix || module.startsWith(`${prefix}.`)) {
      return IMPORT_TO_DISTRIBUTION[prefix];
    }
  }
  return undefined;
}

function isDeclaredPython(module: string, ctx: RuleContext, declared = ctx.deps.python.declared): boolean {
  const parts = module.split('.');
  // A manifest declares distributions, but same-name packages (`requests`)
  // and dotted namespace packages (`google.protobuf`) both appear here.
  for (let index = parts.length; index > 0; index -= 1) {
    const candidate = parts.slice(0, index).join('.');
    if (declared.has(normalizePythonName(candidate))) return true;
  }
  const distribution = distributionFor(module);
  if (distribution && declared.has(normalizePythonName(distribution))) return true;
  const root = parts[0] ?? module;
  for (const alias of DISTRIBUTION_ALIASES[root] ?? []) {
    if (declared.has(normalizePythonName(alias))) return true;
  }
  if (NAMESPACE_PREFIXES.has(root)) {
    const prefix = `${normalizePythonName(root)}-`;
    for (const name of declared) {
      if (name.startsWith(prefix)) return true;
    }
  }
  return false;
}


function insideTypeChecking(node: AstNode): boolean {
  let current = node.parent;
  while (current) {
    if (current.type === 'if_statement') {
      const condition = current.childForFieldName('condition')?.text ?? '';
      if (/TYPE_CHECKING/.test(condition)) return true;
    }
    current = current.parent;
  }
  return false;
}

function insidePlatformGuard(node: AstNode): boolean {
  let current = node.parent;
  while (current) {
    if (current.type === 'if_statement') {
      const condition = current.childForFieldName('condition')?.text ?? '';
      if (
        /sys\.platform|os\.name|platform\.system\s*\(|sys\.version_info|platform\.python_version\s*\(|six\.PY2|\bPY2\b/.test(
          condition,
        )
      ) {
        return true;
      }
    }
    current = current.parent;
  }
  return false;
}

function isLockedPython(module: string, ctx: RuleContext): boolean {
  const installed = ctx.deps.python.installed;
  if (installed.size === 0) return false;
  const parts = module.split('.');
  for (let index = parts.length; index > 0; index -= 1) {
    if (installed.has(normalizePythonName(parts.slice(0, index).join('.')))) return true;
  }
  const distribution = distributionFor(module);
  if (distribution && installed.has(normalizePythonName(distribution))) return true;
  const root = parts[0] ?? module;
  for (const alias of DISTRIBUTION_ALIASES[root] ?? []) {
    if (installed.has(normalizePythonName(alias))) return true;
  }
  return false;
}

export const phantomImport: Rule = {
  meta: {
    id: 'py/phantom-import',
    title: 'Import is neither declared nor present',
    summary:
      'Adds an import that no manifest declares and no file in the repository provides. The classic signature of a package the model invented.',
    severity: 'error',
    confidence: 'high',
    languages: ['python'],
    tags: ['dependencies', 'hallucination'],
  },
  run(ctx) {
    if (ctx.language !== 'python') return [];
    const drafts: RuleDraft[] = [];
    const manifests = ctx.deps.python.manifests;

    for (const { node, module, root } of pythonImports(ctx.root)) {
      if (PYTHON_STDLIB.has(root)) continue;
      if (IMPLICIT_MODULES.has(root)) continue;
      if (ctx.deps.ignoredModules.has(root) || ctx.deps.ignoredModules.has(module)) continue;
      // Private C-extension modules (`_socket`, `_decimal`, `_winapi`, ...) are
      // builtins; no project declares them in a manifest.
      if (root.startsWith('_')) continue;
      if (isDeclaredPython(module, ctx)) continue;
      if (ctx.deps.python.localModules.has(root)) continue;
      if (isOptionalImport(node)) continue;
      if (insideTypeChecking(node) || insidePlatformGuard(node)) continue;

      // A lockfile pins transitive and extra-installed distributions. They are
      // not declared directly, but they are present, so the report must not
      // claim the package is missing from the environment.
      const locked = isLockedPython(module, ctx);
      const elsewhere =
        !locked && ctx.deps.repositoryDeclared
          ? isDeclaredPython(module, ctx, ctx.deps.repositoryDeclared.python)
          : false;
      drafts.push({
        message: locked
          ? `\`${module}\` is imported but not declared in any manifest (a lockfile pins it)`
          : elsewhere
            ? `\`${module}\` is imported but not declared in this project (another project in the repository declares it)`
            : `\`${module}\` is imported but not declared in any manifest and not present in this repository`,
        start: startOf(node),
        end: endOf(node),
        snippet: snippetOf(ctx, node),
        // Test suites monkey-patch sys.path; keep the fact but do not fail CI.
        ...(locked || elsewhere || isTestPath(ctx.classificationFile) ? { confidence: 'medium' as const } : {}),
        evidence: [
          `import: ${truncate(node.text, 100)}`,
          locked ? 'found in a lockfile (installed transitively or through an extra)' : '',
          elsewhere ? 'declared by a sibling project in the same repository' : '',
          manifests.length > 0
            ? `manifests checked: ${manifests.join(', ')}`
            : 'no Python dependency manifest found (pyproject.toml, requirements*.txt, setup.py, Pipfile)',
        ].filter(Boolean),
        help:
          'Add it to your manifest, remove the import, or wrap it in try/except ImportError if it is optional.',
      });
    }
    return drafts;
  },
};
