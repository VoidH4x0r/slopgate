import { builtinModules } from 'node:module';
import type { AstNode } from '../../ast.ts';
import type { Rule, RuleDraft } from '../../types.ts';
import {
  ancestorOfType,
  collapseWhitespace,
  descendantsOfType,
  endOf,
  isTestPath,
  snippetOf,
  startOf,
  walk,
} from '../helpers.ts';

/**
 * Specifier handling for `ts/phantom-import`: what an import string points
 * at, and whether it is a Node builtin, an asset, a bundler virtual module or
 * a tsconfig alias.
 */

const NODE_BUILTINS = new Set(builtinModules.flatMap((name) => [name, `node:${name}`]));

const ASSET_SPECIFIER =
  /\.(css|scss|sass|less|styl|svg|png|jpe?g|gif|webp|avif|ico|json|wasm|mdx?|txt|graphql|gql|vue|svelte|astro|html?)(\?.*)?$/i;
const VIRTUAL_SPECIFIER =
  /^(virtual|vite|webpack|bun|deno|astro|parcel|rollup|pnp|data|file|https?|blob|cloudflare|workerd):|^(?:@|~)\/|^\$(?:lib|app|env)\/|^(?:npm|jsr):/;


export function stringLiteralValue(node: AstNode | null | undefined): string | undefined {
  if (!node || node.type !== 'string') return undefined;
  const raw = node.text;
  if (raw.length < 2) return undefined;
  return raw.slice(1, -1);
}

export function sourceString(node: AstNode): string | undefined {
  const field = node.childForFieldName('source');
  const fromField = stringLiteralValue(field);
  if (fromField !== undefined) return fromField;
  // Only imports may use the fallback; `export default 'hello'` has a string
  // child but no module source.
  if (node.type !== 'import_statement') return undefined;
  const requireClause = descendantsOfType(node, ['import_require_clause'])[0];
  if (requireClause) {
    const requireSource = stringLiteralValue(requireClause.childForFieldName('source'));
    if (requireSource !== undefined) return requireSource;
  }
  for (let i = node.namedChildren.length - 1; i >= 0; i -= 1) {
    const child = node.namedChildren[i];
    const value = stringLiteralValue(child);
    if (value !== undefined) return value;
  }
  return undefined;
}

interface ImportRef {
  node: AstNode;
  specifier: string;
}

function moduleSpecifiers(root: AstNode): ImportRef[] {
  const refs: ImportRef[] = [];
  walk(root, (node) => {
    if (node.type === 'import_statement' || node.type === 'export_statement') {
      const specifier = sourceString(node);
      if (specifier) refs.push({ node, specifier });
      return false;
    }
    if (node.type === 'call_expression') {
      const fn = node.childForFieldName('function');
      const fnName = fn ? collapseWhitespace(fn.text) : '';
      if (fnName === 'require' || fnName === 'import') {
        const args = node.childForFieldName('arguments');
        const specifier = stringLiteralValue(args?.namedChildren[0]);
        if (specifier) refs.push({ node, specifier });
      }
    }
    return true;
  });
  return refs;
}

function packageRootOf(specifier: string): string {
  const parts = specifier.split('/');
  if (specifier.startsWith('@')) return parts.slice(0, 2).join('/');
  return parts[0] ?? specifier;
}

function matchesAlias(specifier: string, aliases: readonly string[]): boolean {
  if (aliases.includes(`=${specifier}`)) return true;
  return aliases.some((alias) => {
    if (alias.startsWith('=')) return false;
    if (alias.startsWith('*')) return specifier.startsWith(alias.slice(1));
    const clean = alias.replace(/\/+$/, '');
    return specifier === clean || specifier.startsWith(`${clean}/`);
  });
}

export const phantomImport: Rule = {
  meta: {
    id: 'ts/phantom-import',
    title: 'Import is not a dependency',
    summary:
      'Finds imports of packages that package.json never declares (and, worse, that are not even installed). The most common way AI code fails to run anywhere but the machine it was written on.',
    severity: 'error',
    confidence: 'high',
    languages: ['typescript', 'tsx'],
    tags: ['dependencies', 'hallucination'],
  },
  run(ctx) {
    if (ctx.language === 'python') return [];
    const drafts: RuleDraft[] = [];
    if (!ctx.deps.node.hasPackageJson) return drafts;

    const { declared, installed, workspaces, aliases } = ctx.deps.node;

    for (const { node, specifier } of moduleSpecifiers(ctx.root)) {
      if (specifier.startsWith('.') || specifier.startsWith('/')) continue;
      if (NODE_BUILTINS.has(specifier)) continue;
      if (specifier.startsWith('#')) continue;
      if (ASSET_SPECIFIER.test(specifier)) continue;
      if (VIRTUAL_SPECIFIER.test(specifier)) continue;
      if (matchesAlias(specifier, aliases)) continue;
      // `try { require('optional-dep') } catch {}` is the optional-dependency idiom.
      if (ancestorOfType(node, ['try_statement'])) continue;

      const pkg = packageRootOf(specifier);
      if (NODE_BUILTINS.has(pkg)) continue;
      // Exact path aliases match one module, not every child of its package
      // root; only prefix aliases may claim a package subpath.
      if (matchesAlias(pkg, aliases.filter((alias) => !alias.startsWith('=')))) continue;
      if (declared.has(pkg) || workspaces.has(pkg)) continue;
      if (ctx.deps.ignoredModules.has(pkg)) continue;

      const isInstalled = installed.has(pkg);
      const elsewhere = ctx.deps.repositoryDeclared?.node.has(pkg) ?? false;
      drafts.push({
        message: isInstalled
          ? `\`${pkg}\` is imported but not listed in package.json`
          : elsewhere
            ? `\`${pkg}\` is imported but not listed in this package.json (another package in the workspace declares it)`
            : `\`${pkg}\` is imported but is not a dependency and is not installed`,
        start: startOf(node),
        end: endOf(node),
        snippet: snippetOf(ctx, node),
        confidence: isInstalled || elsewhere || isTestPath(ctx.classificationFile) ? 'medium' : 'high',
        evidence: [
          `specifier: ${specifier}`,
          isInstalled ? `found in node_modules/${pkg}` : `not found in node_modules/${pkg}`,
          elsewhere ? 'declared by another package in the same repository' : '',
          'not listed in dependencies, devDependencies, peerDependencies or optionalDependencies',
        ].filter(Boolean),
        help: isInstalled || elsewhere
          ? 'Add it to package.json so a fresh install reproduces your build.'
          : 'A package that is not installed cannot be run. Check the name on npm: this is the signature of a hallucinated package.',
      });
    }
    return drafts;
  },
};
