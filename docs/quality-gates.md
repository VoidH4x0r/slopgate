# Quality gates

Status: added after 1.0.3. This page describes the automated gates on `main` and how to reproduce them locally.

## On every pull request

- **Tests and coverage.** The Linux test job runs `npm test`, then `npm run test:coverage`, which enforces line 95%, branch 85% and function 92% over `src/`.
- **CodeQL.** JavaScript/TypeScript with the `security-and-quality` query suite. Results appear in the repository Security tab. A finding does not fail the check by default; the check fails only when the analysis itself fails.
- **Dependency review.** Fails a pull request that introduces a `high` or `critical` vulnerability in a runtime dependency (`fail-on-scopes: runtime`). Development-only dependencies are not gated.
- **Documented claims.** `npm run check:docs` re-derives the numbers the documentation restates — the scoped `npx` pin, the registered rule count, the coverage thresholds, the CPython budget and the benchmark headline (high findings, corpus lines, labeled precision, seeded recall, JavaScript files, the AI corpus and the label count) — and fails when one of them is out of date. The benchmark numbers are compared with `benchmark/results.json` and `benchmark/labels.json`, the last recorded run that the weekly drift check keeps honest; the status line in `docs/benchmark.md` is required, so deleting it fails instead of passing silently. The documentation does not restate the test count; `npm test` prints it.
- **Import direction.** `npm run check:imports` fails when a module imports one it must not depend on: a rule cannot import the CLI, the MCP server, the engine, the project scanner or a reporter; a reporter cannot import the entry points or the engine; `src/types.ts` and `src/ast.ts` stay importable from anywhere; `src/` cannot reach into `test/`, `scripts/`, `dist/` or another package; the VS Code extension cannot reach into `src/`. It also fails on an import cycle. The rules describe the layering the tree already has, so a failure means a new edge. `npm run lint` enforces the same layering through `no-restricted-imports`: the script resolves each specifier against the file system while ESLint matches the text as written, so each catches an edge the other cannot see. `test/eslint-layering.test.ts` pins the ESLint blocks, so deleting or narrowing one fails the suite.
- **Lint.** `npm run lint` runs ESLint 10 with `typescript-eslint` over `src/`, `test/`, `scripts/` and the VS Code extension. TypeScript 7 ships without a compiler API, which `typescript-eslint` needs, so `typescript` resolves to `@typescript/typescript6` (the compatibility package) while the native TypeScript 7 compiler is installed under the `typescript7` alias and provides `tsc`. The alias is not called `@typescript/native` because `@typescript-eslint/typescript-estree` already declares a dependency under that name, and sharing it made `npm ci` disagree between npm 10 and npm 11. `npm run typecheck` is the fast native compiler; `npm run typecheck:compat` runs the 6.0 compiler over the same tree. Both are green.

## On `main` and on a schedule

- **CI.** The full Linux and Windows matrix, the packed-tarball smoke tests and the VS Code extension.
- **CodeQL.** Also runs on every push to `main` and weekly.
- **Full benchmark.** Weekly (Monday 02:41 UTC) and on manual dispatch. It fetches CPython 3.14.7, Go 1.24.0, Rust 1.83 `rust-src`, the nine published npm tarballs, Tape and the AI corpora, then compares the fresh run with the committed results through `scripts/check-benchmark-drift.mjs`. The job fails on any change in corpus digest, file or high-confidence count, labeled precision, label reconciliation, seeded recall, a parse-error drift beyond 5%, or a CPython scan over 25 seconds.

## Action pinning

Every `uses:` reference in `.github/workflows/` is pinned to a 40-character commit with a `# vX.Y.Z` comment. Dependabot checks the `github-actions` ecosystem weekly and opens update pull requests.

## Reproducing locally

```bash
npm run test:coverage
node scripts/check-benchmark-drift.mjs --new benchmark/results.json --baseline benchmark/results.json
```

The full benchmark needs the external corpora. `node scripts/benchmark.mjs --help` lists the flags, and [benchmark.md](benchmark.md) documents the corpus versions and commands.

## Branch protection

`main` requires a pull request and every required status check. Direct pushes are rejected.
