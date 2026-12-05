import type { Rule } from '../../types.ts';
import { phantomImport } from './imports.ts';
import { noopTest, tautologicalAssert } from './tests.ts';
import { deadBranch, stubFunction, swallowedException, unreachable } from './bodies.ts';

/** The TypeScript/TSX rules, in the order `slopgate rules` prints them. */
export const typescriptRules: Rule[] = [
  phantomImport,
  noopTest,
  tautologicalAssert,
  stubFunction,
  swallowedException,
  deadBranch,
  unreachable,
];
