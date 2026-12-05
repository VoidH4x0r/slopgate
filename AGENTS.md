# Agent guide

How to run this repository, the three boundaries that matter, and what "done" means.

## Run

```bash
npm ci                    # Node 23.6+ to run the suite from source
npm run verify            # the full gate; run before calling anything done
npm test                  # suite only
npm run lint              # ESLint only
npm run build && node dist/cli.js <path> --fail-on high   # scan something
```

`verify` = typecheck, encoding, hygiene, performance, links, docs claims, imports, lint, coverage, build, self-scan, pack.

## Boundaries

1. **Runtime dependencies.** Two ship (`web-tree-sitter`, `@types/emscripten`).
   Ask before adding one; a dev dependency that replaces a hand-rolled check is
   fine. *Not machine-enforced.*
2. **Publishing.** No `npm publish`, no `v*` tag, no GitHub release; the release
   workflow runs when the maintainer pushes a tag. *Not machine-enforced.*
3. **Rule behavior.** A rule change needs a fixture test that fails without it,
   and `docs/benchmark.md` has to agree with `benchmark/results.json`.
   *Enforced by `test:coverage` and `check:docs`.*

## Verification

- Done = `npm run verify` exits 0 and the pull request shows that output.
- `main` takes a change only through a pull request with all 14 required checks
  green, admins included; there is no direct-push path, so one process covers
  every change that lands.
- Every behavior change has a test that fails before it.
- `test:coverage` enforces line 95 / branch 85 / function 92 over `src/`.
- `check:imports` failing means a design change, not a style fix.
- Evidence, not claims.

## Human judgement

- Precision before coverage: a missed defect costs less than a finding a reviewer
  cannot act on. The labeled side is checked — `scripts/check-benchmark-drift.mjs`
  fails when labeled precision, the high count or a label goes stale, and
  `benchmark/labels.json` is labelled by hand. "Prefer the miss" itself is not
  machine-checked.
- Is a finding a false positive? `benchmark/labels.json` is reviewed by hand.
- What to build next, and when to release.
