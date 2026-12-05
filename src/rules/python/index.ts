import type { Rule } from '../../types.ts';
import { phantomImport } from './imports.ts';
import { noopTest, tautologicalAssert } from './tests.ts';
import { deadBranch, stubBody, swallowedException, unreachable } from './bodies.ts';

/** The Python rules, in the order `slopgate rules` prints them. */
export const pythonRules: Rule[] = [
  phantomImport,
  noopTest,
  tautologicalAssert,
  stubBody,
  swallowedException,
  deadBranch,
  unreachable,
];
