# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- Tests for the CLI argument parser, the MCP request validation, the three reporters and the Python test rules now cover the branches they had left behind. Most of the gap was error paths that only a malformed request or an unusual flag reaches; the branch margin over the coverage gate is about four times wider.
- `AGENTS.md` — how to run the gates, the three boundaries that matter (runtime dependencies, publishing, rule behavior) and what "done" means. Each boundary is marked as machine-enforced or not.
- The module layering is now also enforced by `npm run lint` through `no-restricted-imports`: a rule cannot import the CLI, the MCP server, the engine, the project registry or a reporter; a reporter cannot import the entry points or the engine; `src/types.ts` and `src/ast.ts` may only import each other; `src/` cannot import `test/`, `scripts/`, `dist/` or another package; the VS Code extension cannot import `src/`. `check:imports` resolves each specifier against the file system and reports cycles, ESLint matches the text as written, so each catches an edge the other cannot see. `test/eslint-layering.test.ts` pins the blocks and the vocabulary regex, so removing one fails the suite instead of passing silently.
- `npm run lint` runs ESLint 10 with `typescript-eslint` over `src/`, `test/`, `scripts/` and the VS Code extension, and is part of `npm run verify` and CI. TypeScript 7 ships no compiler API for `typescript-eslint`, so `typescript` resolves to `@typescript/typescript6` and the native TypeScript 7 compiler is installed under the `typescript7` alias (`tsc`); `npm run typecheck:compat` runs the 6.0 compiler over the same tree.
- `npm run check:imports` enforces the module layering: a rule cannot import the CLI, the MCP server, the engine, the project scanner or a reporter; a reporter cannot import the entry points or the engine; `src/types.ts` and `src/ast.ts` may only import each other; `src/` cannot reach into `test/`, `scripts/`, `dist/` or another package; the VS Code extension cannot reach into `src/`. Import cycles fail too. Every edge in the current tree passes, so a failure is a new edge.
- `npm run check:docs` also verifies the benchmark headline. The status line in `docs/benchmark.md`, the README measurement sentence and table rows, the precision FAQ, the label sentence, the Chinese summary and the roadmap baseline row are compared with `benchmark/results.json` and `benchmark/labels.json`; a number that no longer matches fails `verify`, and deleting the status line fails instead of passing silently.
- `scripts/check-docs-claims.mjs` (`npm run check:docs`, part of `npm run verify` and CI) fails when a document restates a fact the repository can compute and the fact is out of date: the scoped `npx` pin, the registered rule count, the coverage thresholds and the CPython scan budget. The `README.md` and `CONTRIBUTING.md` no longer restate the test count, which changes with every added test.

### Changed
- `test/mcp.test.ts` — 673 lines holding 31 tests — is split into `test/mcp-protocol.test.ts` (JSON-RPC framing and lifecycle), `test/mcp-tools.test.ts` (the five tools) and `test/mcp-project.test.ts` (project root, config, cache and baseline behaviour), with the shared `finding` / `config` / `scanResult` / `makeServer` / `call` helpers moved verbatim into `test/mcp-helpers.ts`. The largest file is 276 lines. Every test body is a move; only the helper module gained `export` keywords.
- `src/cli.ts` — 715 lines holding flag parsing, the help text, three commands, the scan pipeline and the entry guard — is split into `src/cli/`: `args.ts` (flags, `Options`, help text), `io.ts` (`CliIo` and the output helpers), `version.ts`, `init.ts`, `scan.ts` (the pipeline) and `main.ts` (command dispatch). `src/cli.ts` keeps the shebang, the self-execution guard and the re-exports, so `dist/cli.js` stays the same file for the bin, the extension and the tests. The largest module is 254 lines. One path changed with the move: `readVersion` now reads `../../package.json`. The import-direction guard now also covers `src/cli/`, so a rule still cannot import the CLI.
- `test/rules-python.test.ts` — 733 lines holding 59 tests across seven rules, interleaved in the order the rules were added — is split into `test/rules-python-imports.test.ts`, `test/rules-python-tests.test.ts` and `test/rules-python-bodies.test.ts`, one file per module of `src/rules/python/`. The largest file is 387 lines. Every test body is a move; only the helper import is rebuilt per file, and `CONTRIBUTING.md` points a new rule at the matching file.
- `src/rules/python.ts` — 930 lines holding eight rules plus import resolution, assertion detection and the comment-explanation helpers — is split into `src/rules/python/`: `imports.ts` (`py/phantom-import`), `tests.ts` (`py/noop-test`, `py/tautological-assert`), `bodies.ts` (the other four) and `index.ts`, which keeps the reporting order. The largest module is 442 lines.
- `src/rules/typescript.ts` — 937 lines holding eight rules plus the `node:assert` and test-shape helpers — is split into `src/rules/typescript/`: `imports.ts` (specifier handling), `assertions.ts` (`node:assert` recognition), `tests.ts` (`ts/noop-test`, `ts/tautological-assert`), `bodies.ts` (the other four) and `index.ts`, which keeps the reporting order. The largest module is 354 lines.
- `src/deps.ts` — 1,114 lines holding five manifest formats, two parsers and the project-root walk — is split into `src/deps/`: `fs.ts`, `paths.ts`, one module per language and `project.ts` for `loadProjectDeps`. The largest module is 416 lines. Every line is a move; `import` paths in the source tree and two tests changed, behaviour did not.
- The CPython scan budget is 25 s instead of 20 s. Two consecutive CI runs on the same runner class measured 19,237 ms and 18,777 ms, so the old budget failed on runner speed rather than on a regression. The drift checker still fails on any change in corpus digest, file count, high-confidence count or precision; `SLOPGATE_MAX_CPYTHON_MS` overrides the budget locally.

### Fixed
- `src/diff.ts` no longer guards a lookup with a condition that is always true at that point: the hunk parser has already skipped the lines where the file is unknown.
- `scripts/set-repo.mjs` counts the placeholder replacements by splitting on the slug instead of building a regular expression out of it, so a slug cannot change the counting regex.
- `scripts/benchmark.mjs` reads the previous results file without an existence check first, so the check and the later write cannot disagree about which file they mean. A missing file still means "no previous run"; a corrupt one still stops the run.
- `test/rules-go.test.ts` asserts on the finding message with `includes` instead of an unanchored regular expression, which is what the assertion meant.
- Two open code-scanning alerts on `src/deps.ts` are fixed: the requirements-file name matcher no longer uses a regular expression whose overlapping alternatives backtrack quadratically on a long `-requirements-…` name, and a tsconfig `paths` alias is built by slicing the key instead of passing a directory name as a `String.replace` replacement pattern, where `$&` would have expanded. Ordinary file names and alias values resolve exactly as before.
- `docs/rules.md` documented only the test-file demotion for `py/phantom-import` and `ts/phantom-import`. Both rules have shipped three demotions since 1.0.4 — a package a lockfile pins or a sibling project declares, and a test file — so the prose now states all three and matches the confidence the code emits.

## [1.0.4] - 2026-11-26

### Added
- `benchmark/ai-pr/` — a real AI pull request corpus: 150 merged PRs from six coding agents across 121 repositories (703 files, 461,062 lines), with per-PR provenance, a structural skeleton for import resolution, per-fingerprint tp/fp labels and 82 high-confidence findings that are all labeled `tp`.
- `scripts/fetch-ai-pr-corpus.mjs` verifies the release asset's SHA-256 and unpacks it; `scripts/benchmark-ai-pr.mjs` scans only the changed files and fails on unlabeled, stale or missing corpus entries.
- `npm run test:coverage` enforces line 95%, branch 85% and function 92% in `src/`; `npm run verify` now uses it instead of the plain sandbox suite.
- `scripts/check-benchmark-drift.mjs` compares a fresh benchmark run with the committed baseline: corpus digest, file and high-confidence counts, labeled precision, stale/unlabeled labels, seeded recall, parse-error drift and the CPython duration budget.
- Unit tests for the drift checker (9 cases) and a test that rejects any workflow action not pinned to a full commit SHA.

### Fixed
- The AI PR corpus benchmark unpacks the corpus under the user cache directory and pins every resolution root to the corpus entry. A cache inside the checkout previously let the project resolver walk up into slopgate's own manifests, which changed the result (99 high findings instead of 82 on Linux CI).
- `py/phantom-import` and `ts/phantom-import` consult every project manifest in the repository before claiming a package is missing. Imports that a sibling subproject or workspace package declares are reported at medium confidence instead of high.
- `py/phantom-import` and `ts/phantom-import` no longer claim a package is missing when a lockfile pins it: `uv.lock`, `poetry.lock`, `pdm.lock`, `Pipfile.lock`, `package-lock.json`, `pnpm-lock.yaml` and `yarn.lock` are read, and a locked package is reported at medium confidence with the lockfile as evidence.
- Benchmark corpus digests are hashed in sorted relative-path order with CRLF normalized to LF, so a Windows and a Linux checkout of the same tree share one identity and the scheduled benchmark does not report false drift.
- The scheduled benchmark runs every corpus group even when one fails and uploads the result files as an artifact for diagnosis.
- The scheduled benchmark checks out the Tape repository at `v5.11.0` instead of packing the npm tarball, which does not ship the `test/` and `example/` trees.
- Committed benchmark digests refreshed to the canonical (path-sorted, CRLF-normalized) values.

### Changed
- 502 tests.
- CI now runs the coverage-gated suite; every workflow `uses:` is pinned to a commit SHA and Dependabot updates the `github-actions` ecosystem weekly.
- Added CodeQL (`javascript-typescript`, `security-and-quality`), dependency review (runtime, high/critical) and a weekly full benchmark that compares fresh results with the committed baseline through `scripts/check-benchmark-drift.mjs`.
- Added [docs/quality-gates.md](docs/quality-gates.md) and linked it from the docs map.

## [1.0.3] - 2026-11-24

### Changed
- 478 tests.
- Release alignment: the npm artifact is rebuilt from the reviewed `main` branch, including the baseline v2 message fingerprints, Python setup/dev-requirements parsing, TS e2e/malformed tsconfig handling, `go.work` sibling requires, semantic representative fixes and the other post-1.0.2 review fixes that were committed after the 1.0.2 tarball.
- Refreshed README, Chinese guide, MCP/integrations/contract/rules/roadmap docs and demo artwork; the demo now reflects the real 12-finding `fixtures/demo` output.
- Dev toolchain: TypeScript 7.0.2 with explicit `rootDir`; CI actions `checkout@v7` / `setup-node@v7`; Dependabot ignores incompatible `web-tree-sitter >= 0.26` and `@types/node >= 21`.
- Release workflow is idempotent (skip an already-published version), fails clearly when a new version has no `NPM_TOKEN`, and creates/updates the GitHub release for the tag.

### Security
- Added `check:hygiene` to `verify` and Linux/Windows CI: tracked credentials, private keys, absolute home paths and local build/package artifacts are rejected.
- `.gitignore`/`.gitattributes` now cover VSIX, TypeScript build caches, archives and common databases.

## [1.0.2] - 2026-11-23

### Documentation
- Rewrote the English README around the review loop, added a tested "How it works" pipeline image, refreshed the demo GIF/PNG from the current `fixtures/demo` output (12 high findings), and corrected stale Go/`go.work`, MCP tool and demo-count claims.
- Expanded the Chinese guide into a full task-oriented manual covering installation, baseline/diff adoption, AI-code auditing, configuration, suppression, CI, MCP, VS Code, rules, benchmarks, performance and limitations.
- Greatly expanded the MCP and integrations guides (tools table, agent loop, batch/error behaviour, GitHub Action/SARIF/annotations, pre-commit, adoption order) and refreshed the VS Code README, settings, multi-root diagnostics and version 0.1.1.
- Updated `docs/rules.md` test-path and tsconfig/Go resolution details, `docs/contract.md` public exports/fingerprint/MCP batch semantics, and `docs/roadmap.md` to the 32-rule/1.0.2 state.

### Fixed
- Python safe fix removes a trailing `;` and validates the rewritten file with tree-sitter before writing; a would-be syntax error is skipped instead of written.
- Duplicate detection now receives `.js`/`.jsx`/`.tsx` (tsx grammar), compares Node spans instead of wrapper identity, covers assigned arrow/function expressions and generators, keeps literal whitespace exact, and preserves renamed semantic members when others are exact clones.
- `scanProject()` creates fresh project-rule instances per call; concurrent scans no longer share candidate state.
- Go generated/build-tag detection scans the header before `package` (no 20-line cap); `src/bin` is no longer globally ignored for Rust; `go/unreachable` covers switch/select case bodies and ignores empty statements; `go/noop-test` excludes methods and `Testhelper`; Go duplicate rules skip platform/generated files; parenthesized/initializer `err != nil` conditions and raw-string not-implemented panics are recognized.
- Rust accepts own `crateName`/`[lib] name`, inline `mod` declarations, inline Cargo `package =` aliases, `use ... as`, `{...}` groups and `r#` roots, recognizes positive `cfg(test)` / function-level `cfg(test)` while not treating `not(test)` or `feature = "test"` as test-only, root `sys/`, `src/bin`, and Cargo hyphen/workspace/target/aliased dependency tables.
- Go/Rust generated markers are only honored in the file header before `package` / the first item; `go/duplicate-block` and `rs/duplicate-block` share the same generated helper as file rules.
- `--fix-dry-run` and MCP `preview_fix` now run the same tree-sitter parse validation as writes; an invalid rewrite is skipped in preview too.
- VS Code receives `reportRoot` in JSON and resolves monorepo/subdirectory findings correctly; Windows `.cmd`, TSX/JSX and the quick-fix target document are handled.
- MCP `scan_diff` uses the repo-root prefix and `scan_path` forwards requested confidence into collection.
- Nested fix edits covered by an outer deletion are dropped instead of rejecting the whole file; multi-line decorators are handled by `ignore-next-line`.
- `test:sandbox` skips the git-backed `--fix --diff` test instead of failing the release gate.
- Added `@types/emscripten` so clean consumers can typecheck the published declarations with `skipLibCheck: false`.
- VS Code uses `cross-spawn` without a shell on Windows; workspace paths and arguments are never concatenated into a `cmd.exe` command line.
- Suppression directives are matched against actual comment text, so string literals cannot disable a file or line.
- Python requirements files under `requirements/`, `requirements-*.txt`, `-r` includes and PEP 508 direct references are parsed.
- TS `export default 'string'` is no longer a phantom import; `node:test` options-object skip/todo is honored; `expect(true).toBeTruthy()`, `import = require` and switch-case unreachable are covered.
- Go `go.work` modules are accepted; parenthesized/initializer `err != nil`, type switch cases, raw-string panic stubs and the exact Go 1.24 stdlib package table are covered.
- Rust inline modules, `use` comments, `#[cfg(test)]` impl blocks, attribute-comment adjacency and Go/Rust exact string whitespace are covered.
- Baseline entries for `rules: { ...: "off" }` are preserved; encoding checks cover Go/Rust/Pyi/MTS/CTS/JSX; release check rejects a tag/version mismatch.
- tsconfig wildcard paths, Python Poetry dependency subtables and optional-import handler typing, MCP root-prefix/`..data`, VS Code multi-root selection, `ScanResult.reportRoot`, TS empty statements and Rust `todo!("...")` are covered.
- MCP now requires `jsonrpc: "2.0"`, validates id/params/arguments types and integer `maxFindings`; stacked suppression directives merge instead of overwriting; Python `except (ValueError, ImportError)` is optional; Rust bindgen block headers and `git+https://`/`file://` PEP 508 references are handled.
- VS Code clears deleted/renamed diagnostics and reports remaining findings after fix; benchmark reports use each corpus's labels file, show parse errors and omit the CPython footer for Go/Rust; schema exports provide a `default` condition.
- Baseline fingerprints include the full finding message (version 2), preventing distinct multi-line imports with the same first line from being absorbed by one baseline entry; Python setup.py extras, `dev-/test-requirements`, TS e2e/mocks/spec paths, malformed tsconfig values, `go.work` sibling `require` sets and same-file semantic representatives are fixed.
- Baseline writes keep findings below the display threshold; MCP subdirectory scans map findings onto the repository-root baseline; suppression directives must start a comment; Python TYPE_CHECKING/os.name guards, common import-to-distribution mappings, PEP 508 extras and except*/handler boundaries are covered.
- TS assertions (`t.assert.*`, Tape members, bare `assert` imports) and `todo: "reason"` options are recognized; Go `/internal/` is only standard-library when the prefix is a stdlib package root; Rust grouped-use comments are stripped before comma splitting.
- RuleContext carries an absolute classification path so scanning a `tests/` directory still treats its files as tests; public `scanProject()` resolves ancestor manifests; parser init retries after failure; unknown `onlyRules` ids fail fast; rule crashes make the CLI exit 2; schema output defines `byLanguage` and `summary`.
- Unborn git repositories treat untracked files as new; conditional `pytest.skip` branches no longer exempt a test; Rust generated headers only match real generated markers; TS destructuring `require` aliases and Tape subtests count as assertion structure; VS Code settings resolve per workspace folder and extension version is 0.1.1.
- Baseline v1 entries preserved by a v2 rewrite are marked legacy and still match; tsconfig `@*`/`~*` wildcards match their prefix; a child `paths` table replaces inherited entries instead of merging them.
- tsconfig `@*`/`~*` only accept paths that exist under the target directory; `references` projects no longer contribute `paths` to the referencing project.
- Wildcard aliases now match exact modules (or a directory `index.*`), not arbitrary children; exact aliases no longer claim a package root's subpaths.
- Root `*` paths and baseUrl-only resolution also use exact local files/index entries instead of directory prefixes.

### Changed
- 478 tests.
- Dev toolchain: TypeScript 7.0.2 with an explicit `rootDir` in `tsconfig.build.json`; `@types/node` stays on the Node 20 line so the minimum supported runtime and the type surface agree.
- CI uses `actions/checkout@v7` and `actions/setup-node@v7`; Dependabot ignores `web-tree-sitter >= 0.26` until the bundled WASM grammars are rebuilt, and `@types/node >= 21` while Node 20 remains the minimum runtime.
- Added `check:hygiene` to `verify` and the Linux/Windows test jobs: it refuses tracked credentials, private keys, absolute home paths and local build/package artifacts; `.gitignore`/`.gitattributes` now cover VSIX, TypeScript build caches, archives and common databases.
- Added `fixtures/go-review` and `fixtures/rust-review` covering switch cases, build tags, generated files, Testhelper/methods, `src/bin`, Cargo aliases/workspace/target dependencies, `cfg(all(test, ...))` and `use ... as`/group/raw roots.
- Benchmarks remain **42 high / 97.6% (41/42) / 30/30 seeded** on the main corpus; Go/Rust/Tape/bundled are **0 high among parsed files**, held-out AI is **8/8 labeled high**.
- Documentation correction: the 20-file Go/Rust fixture directories are `valueNN` smoke fixtures; build-tag, Testhelper, `cfg(test)`, macro, async and workspace negative cases live in the rule regression tests, not those directories.
- MCP now treats only a missing `id` as a notification, responds to `id: null`, rejects invalid `jsonrpc`, and negotiates only known protocol versions.

## [1.0.1] - 2026-11-23

### Fixed
- Python safe fix removes a trailing `;` and validates the rewritten file with tree-sitter before writing; a would-be syntax error is skipped instead of written.
- Duplicate detection now receives `.js`/`.jsx`/`.tsx` (tsx grammar), compares Node spans instead of wrapper identity, covers assigned arrow/function expressions and generators, keeps literal whitespace exact, and preserves renamed semantic members when others are exact clones.
- `scanProject()` creates fresh project-rule instances per call; concurrent scans no longer share candidate state.
- Go generated/build-tag detection scans the header before `package` (no 20-line cap); `src/bin` is no longer globally ignored for Rust; `go/unreachable` covers switch/select case bodies; `go/noop-test` excludes methods and `Testhelper`; Go duplicate rules skip platform/generated files.
- Rust accepts own `crateName`, handles `use ... as`, `{...}` groups and `r#` roots, recognizes `cfg(all(test, ...))` / function-level `cfg(test)`, root `sys/`, `src/bin`, and Cargo hyphen/workspace/target/aliased dependency tables.
- VS Code receives `reportRoot` in JSON and resolves monorepo/subdirectory findings correctly; Windows `.cmd`, TSX/JSX and the quick-fix target document are handled.
- MCP `scan_diff` uses the repo-root prefix and `scan_path` forwards requested confidence into collection.
- Nested fix edits covered by an outer deletion are dropped instead of rejecting the whole file; multi-line decorators are handled by `ignore-next-line`.
- `test:sandbox` skips the git-backed `--fix --diff` test instead of failing the release gate.
- Added `@types/emscripten` so clean consumers can typecheck the published declarations with `skipLibCheck: false`.

### Changed
- 408 tests.
- Benchmarks remain **42 high / 97.6% (41/42) / 30/30 seeded** on the main corpus; Go/Rust/Tape/bundled are **0 high among parsed files**, held-out AI is **8/8 labeled high**.

## [1.0.0] - 2026-11-23

### Added
- Stable programmatic API via `src/index.ts`: `scanProject`, `applyFixes`, config helpers, rule metadata, public types and `CONTRACT_VERSION = 1`.
- `package.json` `main` / `types` / `exports` for `.`, `./package.json` and `./schema/slopgate.schema.json`.
- `docs/contract.md` and contract snapshot tests for rule ids, JSON fields and SARIF shape.
- `schema/scan-output.schema.json` for machine consumers.
- `docs/zh/README.md` Chinese guide under the encoding contract.
- `THIRD_PARTY_NOTICES.md` for tree-sitter, grammars and runtime licenses.
- `.github/workflows/release.yml` tag-driven `npm publish --provenance`, with `release:check`.
- `check:performance` budget (CPython <= 20s) and benchmark-version/label reconciliation.
- Node 20/22/24 Linux runtime matrix and Node 20/22/24 Windows runtime matrix; Windows Node 24 tests.

### Changed
- 388 tests.
- Benchmark remains **42 high / 97.6% (41/42) / 30/30 seeded** on the main corpus; Go/Rust/Tape/bundled are **0 high**, held-out AI is **8/8 labeled high**.
- `docs/contract.md` makes rule ids, config keys, finding fields, SARIF, MCP methods and exit codes stable for 1.x.

## [0.4.1] - 2026-11-23

### Fixed
- `ts/noop-test` now reports a non-empty body with no statically visible assertion at `medium` confidence instead of `high`; this removes Tape/TAP false positives while empty bodies remain `high`.

### Changed
- 384 tests.
- Tape/TAP corpus added: 185 files / 11,958 lines / **0 high**.
- Held-out AI corpus added: 10 files / 39 lines / **8/8 labeled high**.
- Published Python/JS benchmark is now **42 high / 97.6% (41/42) / 30/30 seeded**; Go and Rust remain **0 high**. The one removed high was the former non-empty `ts/noop-test` finding, now medium.
- Bundled Electron corpus: 6 files / 332 lines / **0 high**.

## [0.4.0] - 2026-11-23

### Added
- Four `*/semantic-duplicate` rules (Python, TypeScript, Go, Rust): identifier/literal-normalized structural clones at `medium` confidence. Exact clones stay on the trusted `*/duplicate-block` path.
- MCP tools `explain_rule` and `preview_fix`; `preview_fix` runs the safe fixer in dry-run mode and never writes.
- `schema/slopgate.schema.json` and a `$schema` reference in the config example.
- Composite GitHub Action (`action.yml`), `.pre-commit-hooks.yaml`, and `docs/integrations.md`.
- `*` semantic duplicate rule metadata in the rule reference and README.

### Changed
- 32 rules and 383 tests.
- Benchmark scale is now 4.19M lines across three languages: 1.1M Python/JS/AI, 2.45M Go and 635k Rust. A bundled Electron corpus adds 6 files / 332 lines with **0 high**. The published Python/JS precision remains **43 high / 97.7% / 30/30 seeded**; Go and Rust have **0 high** findings.
- Tape/TAP and held-out-AI corpora are tracked as follow-up work; they are not claimed as published measurements in 0.4.0.

## [0.3.2] - 2026-11-23

### Added
- `packages/slopgate-vscode` 0.1.0: independent VS Code extension backed by the installed CLI.
- Diagnostics from CLI JSON, workspace/file scan commands, `slopgate.path`/`confidence`/`failOn` settings, an output channel, and quick fixes for the safe `py/unreachable` / `ts/unreachable` subset.
- Five adapter tests and a Linux CI job for the extension.

### Changed
- Root CLI 0.3.2; 28 rules and 378 root tests unchanged.
- The extension does not bundle grammars, reimplement rules, or start a language server; it invokes the CLI with `--format json` and `--no-color`.

## [0.3.1] - 2026-11-23

### Added
- Rust support: tree-sitter-rust grammar, `.rs` discovery, `Cargo.toml` dependency/package parsing, Rust project roots, local module indexing, and Rust dependency context.
- Six Rust rules: `rs/phantom-import`, `rs/noop-test`, `rs/unreachable`, `rs/stub-body`, `rs/swallowed-error`, and `rs/duplicate-block`.
- 20 Rust fixtures, including generated-file, `#[test]`/`#[cfg(test)]`, macro, async and workspace-adjacent negative cases.
- Rust benchmark corpus: 1,494 files / 635,245 lines of Rust 1.83 `rust-src`, **0 high findings**, recorded in `benchmark/rust-results.json`.

### Changed
- 28 rules across Python, TypeScript/JavaScript, Go and Rust; 378 tests.
- Python/JS benchmark remains **43 high / 97.7% (42/43) / 30/30 seeded**; stale labels and unlabeled high findings remain empty.
- `rs/phantom-import` is medium confidence because Rust name resolution cannot be reproduced from a single file; uppercase roots and local modules are accepted.
- Rust precision guards: empty tests with comments/ignore are skipped; unreachable skips test contexts and hoisted items; stub skips test and `sys/` platform backends; swallowed-error only flags empty `if let Err(_)`.

## [0.3.0] - 2026-11-23

### Added
- Go support: tree-sitter-go grammar, `.go` discovery, `go.mod` module/require resolution, Go project roots, and Go dependency context.
- Six Go rules: `go/phantom-import`, `go/noop-test`, `go/unreachable`, `go/stub-body`, `go/swallowed-error`, and `go/duplicate-block`.
- 20 Go fixtures, including generated-file, build-tag, test-helper and table-driven negative cases.
- Go benchmark corpus: 6,090 files / 2,455,171 lines of Go 1.24 source, **0 high findings**, recorded in `benchmark/go-results.json`; `--include` support in the benchmark harness.
- README, rule reference, grammar notices and package metadata now describe Go support.

### Changed
- 22 rules across Python, TypeScript/JavaScript and Go; 364 tests.
- Python/JS benchmark remains **43 high / 97.7% (42/43) / 30/30 seeded**; stale labels and unlabeled high findings remain empty.
- Go precision is deliberately conservative: module-internal package existence is not checked, `go.work` is not resolved, empty tests with an explanatory comment are skipped, and build-tag/platform files are not scanned by stub/unreachable rules.

## [0.2.10] - 2026-11-23

### Added
- `docs/encoding.md`, `scripts/encoding-policy.json`, `scripts/check-encoding.mjs` and `.editorconfig`: explicit UTF-8 policy, English-docs non-ASCII whitelist, localized-docs path contract, and a checker enforced by `npm run verify` and CI.
- `docs/roadmap.md`: release plan through 1.0, priority order, acceptance gates, metrics, risks and next actions.
- Full Windows test job and Windows Node 20 runtime job, in addition to the Windows encoding job.
- `prepack` build step and a `./package.json` export; the packed tarball smoke test remains in CI.
- `--fix` combination coverage for `--diff`, `--confidence`, `--verbose`, `--format`, `--quiet`, `--rule`, and a read-only target.

### Fixed
- `--fix` now refuses to overwrite a read-only file and reports the skipped finding instead of relying on rename semantics.
- `--write-baseline` prunes entries for deleted files when rewriting from the baseline root; entries for existing files outside the scan scope are preserved.

### Changed
- 346 tests.
- Duplicate signature collection at `high` was measured on CPython: about 1 s overhead on a warm 11-12 s scan. It stays enabled because the findings reappear with `--confidence medium`; the measurement is recorded in `docs/benchmark.md`.
- Benchmark unchanged at **43 high / 97.7% (42/43) / 30/30 seeded**; stale labels and unlabeled high findings remain empty.

## [0.2.9] - 2026-11-23

### Fixed
- `hasAsciiRoadRun` now inspects only the current line, so an English line ending followed by a Chinese line containing U+8DEF repetitions is not treated as ASCII context.
- Lines containing other CJK characters are treated as Chinese prose, so a Chinese prose line with U+8DEF repetitions and a numeric suffix no longer false-positives.

### Changed
- 343 tests.
- Benchmark high count remains **43 / 97.7% (42/43) / 30/30 seeded**.

## [0.2.8] - 2026-11-23

### Fixed
- `isCjkDocument` now uses CJK density plus the share of lines containing CJK, so an English document with a single four-character Chinese phrase is not treated as a Chinese document.
- Fenced code blocks are excluded from the CJK density calculation, so a Chinese README with large code samples is still recognized as Chinese.
- Repeated U+8DEF runs are rejected only with ASCII context; short Chinese text no longer false-positives, while ASCII-context repetitions still do.

### Changed
- 343 tests.
- Benchmark high count remains **43 / 97.7% (42/43) / 30/30 seeded**.

## [0.2.7] - 2026-11-23

### Fixed
- The encoding guard now checks every 4+ CJK run: any run containing a known mojibake marker rejects the document, even when an earlier run is clean.
- Repeated `U+8DEF` runs (including whitespace-separated runs) in non-Chinese documents are rejected as `·` mojibake; legitimate Chinese prose examples still pass.

### Changed
- 343 tests.
- Benchmark high count remains **43 / 97.7% (42/43) / 30/30 seeded**.

## [0.2.6] - 2026-11-23

### Fixed
- `isCjkDocument` no longer treats a four-character run of known mojibake markers as evidence of a Chinese document, and no longer requires a 2% CJK ratio (which code-heavy Chinese documents could miss).
- Guard regression: four consecutive U+9225 marker characters are reported as GBK/CP936 mojibake.

### Changed
- 343 tests.
- Benchmark high count remains **43 / 97.7% (42/43) / 30/30 seeded**.

## [0.2.5] - 2026-11-23

### Fixed
- `.slopgate.json` accepts and ignores the standard `$schema` meta key while still rejecting genuinely unknown fields.
- Markdown encoding detection now requires a continuous CJK run (four or more characters), so five isolated mojibake characters cannot masquerade as a Chinese document.

### Changed
- 343 tests.
- Benchmark high count remains **43 / 97.7% (42/43) / 30/30 seeded**.

## [0.2.4] - 2026-11-23

### Fixed
- Unknown `.slopgate.json` keys are rejected with exit 2 instead of being silently ignored.
- `import usb` maps to the `pyusb` distribution, avoiding a phantom-import false positive.
- The markdown encoding guard is language-aware: Chinese documents may contain legitimate `U+8DEF` and rare CJK characters, while English documents still reject known mojibake.
- Added `--fix` coverage for `--confidence`, `--verbose`, and read-only `--fix-dry-run`.

### Changed
- 342 tests.
- Benchmark high count remains **43 / 97.7% (42/43) / 30/30 seeded**.

## [0.2.3] - 2026-11-23

### Fixed
- Restored UTF-8 clean `README.md`, `CHANGELOG.md` and `CONTRIBUTING.md` after a double-decoded docs edit; no CJK mojibake or replacement characters remain.
- Added a markdown encoding guard that rejects `U+FFFD`, known GBK/CP936 mojibake markers, and common Latin-1 mojibake while allowing legitimate CJK text.

### Changed
- 339 tests.

## [0.2.2] - 2026-11-23

### Fixed
- `duplicate-block` signatures include anonymous AST tokens (operators and punctuation); `+=` vs `-=`, `*` vs `/` and `<` vs `>` no longer match.
- A duplicate group reports at most one representative per file; nested helpers are suppressed only when an enclosing function is itself in a duplicate group.
- SARIF now uses `ALL_RULE_BY_ID`, so duplicate rules carry title, summary and tags.
- `--fix` records a BOM-stripped source hash and refuses to apply stale offsets if the file changed between scan and write.

### Changed
- 338 tests.
- README performance section updated to the measured ~13 s CPython benchmark and documents the duplicate-block opt-out for large repositories.
- Benchmark high count remains **43 / 97.7% (42/43) / 30/30 seeded**; the duplicate medium count changed.

## [0.2.1] - 2026-11-22

### Added
- `py/duplicate-block` and `ts/duplicate-block`: exact normalized function/method bodies duplicated across files, at medium confidence. Bodies must span at least 6 lines and 15 leaf tokens; test files, same-file copies and parse-error files are skipped.
- `slopgate --fix` / `--fix-dry-run` for the safe subset: unreachable statements after `return` / `raise` / `break` / `continue`. Fixes are atomic, preserve BOM/CRLF, respect baseline/diff/confidence/rule filters, and are followed by a re-scan.
- `fixtures/ai-generated`: 20-file AI-generated regression corpus with provenance, 32 labeled high-confidence fingerprints and 30/30 seeded recall.

### Changed
- 327 tests.
- Benchmark: **43 high-confidence findings** across 1,115,270 lines, **97.7% labeled precision (42/43)**, **30/30 seeded defects**, 0 high findings on 601 JavaScript files.
- `slopgate rules` now lists 16 rules.

### Planned
- Go and Rust grammars.
- VS Code diagnostics.
- Semantic clone detection beyond exact normalized bodies.

## [0.2.0] - 2026-11-22

### Fixed
- Config `include` / `exclude` globs are matched relative to the config file's directory (or the project root when no config exists), so a root config still governs `slopgate backend` and CLI `--exclude generated/**` works without a config file.
- Registry indexing is scoped to the repository/target, lazy-loads project deps, caches project/non-project ancestor checks, and respects `config.exclude`; MCP rebuilds the index per call so new modules and projects are visible, while configs invalidate on mtime. Non-git scans use a lookup boundary for ancestor manifests and bounded-recursion Python top-level modules (including namespace packages without `__init__.py`) between the package and cwd; this intentionally trades some precision for fewer false positives when a Python-bearing sibling exists above the project.
- Python namespace-package discovery for non-git ancestor modules follows valid package segments up to 5 levels, so `lib/a/b/c/d/module.py` without `__init__.py` is seen from a workspace cwd.
- Python files choose the nearest **Python** manifest rather than a nested Node-only `package.json`; TS files use the nearest `package.json`; indexes cover ancestor manifests and sibling modules.
- Python project markers are derived from the same list as `PYTHON_MANIFESTS` (`requirements-dev.txt`, `environment.yml`, etc.).
- `pytest.warns` / `pytest.deprecated_call` count as assertions, but a plain `warnings.warn()` does not.
- Top-level decorated `pass`/`...` functions remain high-confidence stubs.
- `ts/tautological-assert` no longer treats two calls with the same text as identical.
- `ts/stub-function` recognises `unimplemented` / `Not yet implemented` placeholders.
- Suppression directives inside block comments and before decorators now reach the finding.
- Disabled tests (`test.skip` / `todo` / `fixme`, `xdescribe`/`xcontext`/`xsuite`, including inside `describe.skip`) are skipped; Cypress/Playwright implicit commands demote assertion-free tests to medium.
- `--write-baseline` merges the scanned scope into the root baseline instead of clobbering entries outside it; writes are atomic.
- Empty `--include=`, `--exclude=`, `--rule=`, `--baseline=` and `--write-baseline=` values are rejected; `--diff=` falls back to HEAD.
- Error help paths show the actual package version; `--verbose` docs describe the config/diff details it actually prints.
- `isInDiffWithPrefix` checks the prefixed path before any raw path, avoiding false root-file matches.
- Root scans now resolve dependencies per file: monorepo files use their nearest `pyproject.toml` / `package.json` / requirements file, and Python local-module discovery covers the whole repository rather than only scanned files.
- Non-git scans search parent manifests/configs up to the current working directory boundary while keeping report paths relative to the scan target.
- Vite/TypeScript aliases now come from `tsconfig.app.json`, `tsconfig.node.json`, `jsconfig.json`, `extends`, and project references; `@/`, `~/`, `$lib/`, `$app/`, `$env/`, `npm:` and `jsr:` prefixes are treated as virtual.
- Findings are computed once relative to an explicit report root; CLI/MCP/baseline/diff no longer re-prefix target-relative paths.
- Single-file and subdirectory scans now resolve the nearest project root for manifests, aliases and same-package local modules; output and `--diff` paths use the target directory prefix.
- Namespace distributions such as `google-cloud-storage`, `opentelemetry-api`, `azure-storage-blob`, `ruamel.yaml`, `backports.zoneinfo` and headless OpenCV satisfy their import names.
- `py/tautological-assert` no longer treats two independent calls (`parse("x") == parse("x")`) as identical, while deterministic attribute/subscript expressions still count.
- A mistyped rule id in a suppression directive no longer falls back to suppressing the whole line.
- pnpm/npm-link symlinks under `node_modules` count as installed packages.
- `requirements.in` and `environment.yml` dependency declarations are parsed.
- A `tsconfig.json` `baseUrl` contributes import aliases.
- `slopgate --help` reports the actual package version instead of the fallback.

## [0.1.18] - 2026-11-22

### Changed
- README “Auditing AI-written code” now states the scope of the medium threshold: `pass` / `...` / `throw not implemented` stubs are covered; a bare `return None` is `low`, while `return []` / `{}` / `""` / `False` and empty classes are not reported because they are indistinguishable from legitimate default returns.
- `--strict` on a scan/rules/MCP command prints a stderr hint that it only affects `init` and points to `--confidence medium`; behavior is otherwise unchanged.

### Tests
- 272 tests, including the `--strict` misuse warning.
- Benchmark unchanged at **29 high-confidence findings across 991,705 lines of CPython, 96.6% labeled precision (28/29), 14/14 seeded defects, 0 high findings on 601 JavaScript files**; `staleLabels: []`, `unlabeledHigh: []`.

## [0.1.17] - 2026-11-22

### Added
- `slopgate init --strict` writes `confidence: "medium"` and `failOn: "medium"` into `.slopgate.json` and generates a workflow with `--confidence medium --fail-on medium`, matching the AI-code audit recipe. Default `init` remains high/high for human-maintained repositories.
- README “Auditing AI-written code” section with the baseline-first medium recipe, explaining that implementation stubs are medium by design while test theatre is high.
- `py/stub-body` and `ts/stub-function` docs now state that most real AI-stub findings are at medium confidence.

### Changed
- 271 tests, including `init --strict` config and workflow assertions.
- Benchmark unchanged at **29 high-confidence findings across 991,705 lines of CPython, 96.6% labeled precision (28/29), 14/14 seeded defects, 0 high findings on 601 JavaScript files**; `staleLabels: []`, `unlabeledHigh: []`.

## [0.1.16] - 2026-11-22

### Fixed
- `py/swallowed-exception` classifies the caught type independently of an `as name` binding: `except Exception as error:`, `except BaseException as e:`, `except (Exception,) as e:` and `except* Exception as e:` are high confidence again, with the broad “swallows the error” message instead of “specific error type”.
- Tuples containing `Exception`/`BaseException` are treated as broad; `(ValueError, RuntimeError)` remains specific/medium.

### Changed
- 270 tests, including `as-binding` and `as-binding-more` fixtures covering bindings, `except*`, single-element and mixed tuples.
- Docs note that human-written benchmark corpora rarely exercise AI-specific `except … as e: pass` shapes; regression fixtures cover them until the AI corpus.
- Benchmark unchanged at **29 high-confidence findings across 991,705 lines of CPython, 96.6% labeled precision (28/29), 14/14 seeded defects, 0 high findings on 601 JavaScript files**; `staleLabels: []`, `unlabeledHigh: []`.

## [0.1.15] - 2026-11-22

### Fixed
- MCP `scan_path` now normalizes findings to MCP-root-relative paths inside `defaultMcpDeps.scan` before applying the root baseline, so a baseline written by `slopgate . --write-baseline` suppresses findings for subdirectory and single-file scans too. `scan_diff` is unchanged because it scans the root (empty prefix).
- Removed the duplicate path prefixing from `scan_path`; normalization has one owner and cannot double-prefix.

### Changed
- 267 tests, including root-baseline suppression for MCP directory/file/root scans and no-double-prefix coverage.
- Documented that the MCP server root must be the repository root; select subdirectories with `scan_path`.
- Benchmark unchanged at **29 high-confidence findings across 991,705 lines of CPython, 96.6% labeled precision (28/29), 14/14 seeded defects, 0 high findings on 601 JavaScript files**; `staleLabels: []`, `unlabeledHigh: []`.

## [0.1.14] - 2026-11-22

### Fixed
- MCP `scan_path` resolves config for the requested target with the same nearest-config search as the CLI (package config wins, root config falls back). Configs are cached per resolved config root.
- MCP findings are reported relative to the MCP server root (`packages/app/app.py`), not relative to the scan target (`app.py`).
- MCP uses the target config’s `confidence` as the default when a call omits `confidence`.
- `findGitRoot` / `hasConfig` / `findConfigRoot` moved from `cli.ts` to `config.ts`, shared by CLI and MCP.

### Changed
- 266 tests, including MCP package-vs-root config parity, root-relative paths, and target-confidence behavior.
- Benchmark unchanged at **29 high-confidence findings across 991,705 lines of CPython, 96.6% labeled precision (28/29), 14/14 seeded defects, 0 high findings on 601 JavaScript files**; `staleLabels: []`, `unlabeledHigh: []`.

## [0.1.13] - 2026-11-22

### Added
- Per-package config discovery: `.slopgate.json` / `slopgate.config.json` is searched from the scan target upward to the git repository root, and the nearest config wins. `packages/app` uses its own package config; `src` without one falls back to the root config. Baselines remain shared at the repository root.
- `slopgate init <dir>` writes the config in `<dir>` and the workflow at the repository root, with the workflow command targeting `./<dir>`. Root `init` output is unchanged.
- `--verbose` shows the resolved config path, e.g. `packages/app/.slopgate.json`, not just the filename.

### Changed
- Git-root discovery runs once per scan and is reused for config search, baseline root and output prefix.
- **Behavior change:** `init <subdir>` now writes the config in that subdirectory (0.1.12 wrote it at the repo root); this makes generated package configs actually apply. The workflow still lives at the root.
- 263 tests, including a monorepo package-vs-root config test, package config `init`, and the updated subdirectory init expectations.
- Benchmark unchanged at **29 high-confidence findings across 991,705 lines of CPython, 96.6% labeled precision (28/29), 14/14 seeded defects, 0 high findings on 601 JavaScript files**; `staleLabels: []`, `unlabeledHigh: []`.

## [0.1.12] - 2026-11-22

### Fixed
- Baseline fingerprints are normalized to repository-relative paths, so one baseline written with `slopgate .`, `slopgate src` or `slopgate src/a.py` suppresses the same findings from any target.
- `slopgate init <subdirectory>` writes `.slopgate.json` and `.github/workflows/slopgate.yml` at the repository root, matching scan/config semantics; non-git targets keep the requested directory.

### Changed
- **Migration:** baselines written by 0.1.11 while scanning a subdirectory contain target-relative keys and are no longer matched; recreate them from the root or with the current version. Baselines written from the repository root remain compatible.
- 261 tests, including mixed root/directory/file baseline reads and subdirectory `init`.
- Benchmark unchanged at **29 high-confidence findings across 991,705 lines of CPython, 96.6% labeled precision (28/29), 14/14 seeded defects, 0 high findings on 601 JavaScript files**; `staleLabels: []`, `unlabeledHigh: []`.

## [0.1.11] - 2026-11-22

### Fixed
- `.slopgate.json` and `.slopgate-baseline.json` are now loaded from the nearest git repository root, not from the scan target. `slopgate src` and `slopgate src/a.py` see the same `rules` / `include` / `exclude` / `ignoreModules` / `confidence` / `failOn` settings as `slopgate .`, matching MCP.
- Default and explicit baseline paths resolve from the repository root. `--write-baseline` started from `src` now writes `<repo>/.slopgate-baseline.json`, and later scans from any subdirectory read it.
- Manifest and local-module resolution remains target-scoped, so monorepo packages still use their own `package.json` / `pyproject.toml`.

### Changed
- **Behavior change:** a baseline written by an older version inside a scanned subdirectory is no longer found automatically; move it to the repository root or pass `--baseline`.
- 259 tests, including repo-root config applying to directory/file scans and default-baseline read/write at the root.
- The performance guard now ignores corpora under 1000 ms, so 5% comparisons target the CPython-scale scan rather than JavaScript startup noise.
- Benchmark unchanged at **29 high-confidence findings across 991,705 lines of CPython, 96.6% labeled precision (28/29), 14/14 seeded defects, 0 high findings on 601 JavaScript files**; `staleLabels: []`, `unlabeledHigh: []`.

## [0.1.10] - 2026-11-22

### Fixed
- Reporter output paths are repository-relative when the scan target is inside a git repository. `slopgate src`, `slopgate src/a.py` and absolute targets now emit `src/a.py` in JSON, pretty, SARIF and GitHub annotations instead of `a.py`. The prefix comes from the nearest `.git` marker (filesystem walk, no subprocess); non-git targets keep target-relative paths. Baseline fingerprints and diff filtering continue to use the raw target-relative paths.
- Documented and tested that a rule set to `severity: "info"` stays visible but still fails CI; `off` or a baseline is the exemption mechanism.

### Changed
- 257 tests, including single-file/subdirectory reporter paths, SARIF/GitHub annotations, and the `severity-override` fixture.
- Benchmark findings unchanged at **29 high-confidence findings across 991,705 lines of CPython, 96.6% labeled precision (28/29), 14/14 seeded defects, 0 high findings on 601 JavaScript files**; `staleLabels: []`, `unlabeledHigh: []`.

## [0.1.9] - 2026-11-22

### Changed
- Documented that a config `include` replaces the default Python/TS/JS pattern set, while CLI `--include` appends to it. `--verbose` now prints the effective include count so a reduced file set is visible.
- `py/noop-test` reuses the `function_definition` list already collected by the rule instead of walking the tree a second time for the helper index.
- Added `include-semantics` coverage: default 3 files, config `src/**` 2 files, CLI `--include src/**` 3 files, and verbose shows 11 patterns.

### Unchanged
- No runtime behavior change to include handling; this is documentation and visibility only.
- Benchmark remains **29 high-confidence findings across 991,705 lines of CPython, 96.6% labeled precision (28/29), 14/14 seeded defects, 0 high findings on 601 JavaScript files**; `staleLabels: []`, `unlabeledHigh: []`.
- 255 tests.

## [0.1.8] - 2026-11-22

### Fixed
- `py/noop-test` now looks up only the local helper called by the test’s last statement. The name→node map is a light single walk; `hasAssertion` runs once per called helper and is cached. Test-heavy files no longer scan every function body, and the full CPython benchmark returns to ≈10.98 s (from 11.72 s).
- Unknown rule ids in `.slopgate.json` are now configuration errors (exit 2, MCP tool error), matching `--rule py/nope` and the README exit-code table. `--quiet` no longer hides the message.

### Changed
- 252 tests, including the `bad-rule-config` CLI case, the engine rejection test, and helper-lookup coverage.
- Benchmark findings unchanged at **29 high-confidence findings across 991,705 lines of CPython, 96.6% labeled precision (28/29), 14/14 seeded defects, 0 high findings on 601 JavaScript files**; `staleLabels: []`, `unlabeledHigh: []`.
- Performance-guard recommendation for the large CPython corpus tightened from 10% to 5%.

## [0.1.7] - 2026-11-22

### Fixed
- `py/noop-test` builds its local-helper index lazily, only when a test actually lacks an assertion. This removes the unconditional full-tree walk introduced in 0.1.6 and restores the rule’s scan cost (≈10.4 s → 9.9 s for `--rule py/noop-test` on the full CPython corpus).
- `py/swallowed-exception` checks whether a comment is a real explanation before applying future-work noise. “The caller retries later, so we ignore this error” demotes, while “refactor this later” stays high.

### Added
- Benchmark performance guard: `--max-regression <percent>` compares per-corpus `durationMs` with the previous results file, ignores corpora under 100 ms, and exits 1 on a regression. Intended for same-machine runs.

### Changed
- 250 tests, including the `future-words` fixture and performance-guard unit tests.
- Benchmark findings unchanged at **29 high-confidence findings across 991,705 lines of CPython, 96.6% labeled precision (28/29), 14/14 seeded defects, 0 high findings on 601 JavaScript files**; `staleLabels: []`, `unlabeledHigh: []`.

## [0.1.6] - 2026-11-22

### Fixed
- `py/swallowed-exception` treats future-work wording (`later`, `next sprint/release/iteration`, `someday`, `eventually`) as noise again, while a real cleanup explanation without future wording still demotes.
- `py/noop-test` recognises a test whose last statement calls a module-local helper containing an assertion, reporting it at medium confidence. This matches the TypeScript delegated-helper behaviour; the lexical assertion-name list remains for `verify(...)`-style helpers.

### Changed
- 245 tests, including sixth-round regression fixtures for `noise`, `py-named-helper` and `py-delegated`.
- Benchmark unchanged at **29 high-confidence findings across 991,705 lines of CPython, 96.6% labeled precision (28/29), 14/14 seeded defects, 0 high findings on 601 JavaScript files**; `staleLabels: []`, `unlabeledHigh: []`.

## [0.1.5] - 2026-11-22

### Fixed
- `ts/noop-test` reports a single test-callback parameter passed to a helper (`(t) => runSuite(t)`) as medium (“assertions may be delegated”) instead of high. Multi-parameter table-driven callbacks are not treated as delegation.
- `ts/unreachable` skips erased `type`, `interface` and `declare` declarations after a terminator; `enum`, classes, `let`/`const` and initialised `var` still report.
- `py/swallowed-exception` no longer treats `cleanup`/`refactor`/`next sprint` as blanket noise; only TODO/FIXME/XXX/HACK tags are noise. Comments on the `except` line now count, and inline comments no longer pollute the exception type, so broad handlers keep the “comment explains why” message.
- `ts/stub-function` reports object-literal arrow properties that throw “Not implemented” at medium confidence, matching class methods.

### Changed
- 241 tests, including fifth-round regression fixtures for `delegated-assert`, `ts-type-after-return`, `cleanup-word`, `comment-placement` and the conservative `wording` cases.
- Benchmark unchanged at **29 high-confidence findings across 991,705 lines of CPython, 96.6% labeled precision (28/29), 14/14 seeded defects, 0 high findings on 601 JavaScript files**; `staleLabels: []`, `unlabeledHigh: []`.
- Docs record the accepted above-`try` wording conservatism (a bare “known bug” stays high by design).

## [0.1.4] - 2026-11-22

### Fixed
- `ts/noop-test` recognises the Tape/TAP assertion API again (`t.equal`, `t.deepEqual`, `t.strictEqual`, `t.doesNotThrow`, …), fixing a regression introduced in 0.1.1; a framework matrix test now pins the accepted assertion families.
- `ts/unreachable` no longer reports hoisted `function`/generator declarations or bare `var` statements after a `return`; `let`/`const` and initialised `var` are still reported.
- `ts/stub-function` reports class-method `throw new Error("Not implemented")` at medium confidence; standalone/exported throw-stubs remain high.
- `py/stub-body` skips `dummy_multiprocessing/`-style prefixed directories when the module docstring identifies a no-op shim, while `dummy_data/` remains reported.
- `py/swallowed-exception` only accepts standalone explanatory comments; a trailing comment on a preceding code line no longer demotes. Above-`try` comments need paired failure/intent wording (or a strong phrase such as "harmless"), and TODO/FIXME/refactor comments do not count. Inline comments on the handler line still count.
- `ts/dead-branch` now has the same nearby-comment demotion as `py/dead-branch`.

### Changed
- 228 tests, including fourth-round regression fixtures for `tape-assert`, `hoisted-fn`, `assert-forms`, `above-heuristic`, `above-trailing`, `between-asymmetry` and `dummy-dir-shim`.
- Benchmark unchanged at **29 high-confidence findings across 991,705 lines of CPython, 96.6% labeled precision (28/29), 14/14 seeded defects, 0 high findings on 601 JavaScript files**; `staleLabels: []`, `unlabeledHigh: []`.
- Docs now state that the nine JS packages do not exercise Tape/TAP or bundled output, and record the Electron-asar corpus findings as the motivation for a future JS corpus expansion.

## [0.1.3] - 2026-11-22

### Fixed
- MCP `scan_path` and `scan_diff` now return a tool error (`isError: true`) when zero files match, matching the CLI's exit 2 instead of reporting a clean run.
- `py/swallowed-exception` counts an explanatory comment immediately above `try` (keyword-filtered so a generic "parse the payload" comment does not hide a silent handler), and no longer includes a trailing comment on the last try-body line (off-by-one in the window start).
- `py/stub-body` skips `dummy_threading.py`-style modules again: exact no-op directories plus file stems starting `dummy_`/`noop_`/`_dummy_`; `dummy_data/` and `shims/` real stubs remain reported.
- `ts/noop-test` recognises renamed `node:assert` imports (namespace, default, named aliases and `require` bindings) as assertions.
- The extension language/dialect tables are merged into one map, so an extension cannot be present in one table and silently dropped from discovery.
- Added a docs test that fails when README or the demo artwork version disagrees with `package.json`; RELEASE now lists the docs update.

### Changed
- 193 tests, including third-round regression fixtures for `window`, `renamed-assert` and `dummy-variants`.
- Benchmark re-run: **29 high-confidence findings across 991,705 lines of CPython, 96.6% labeled precision (28/29), 14/14 seeded defects detected, 0 high findings on 601 JavaScript files.** One 0.1.2 label became stale after the comment-window change and was pruned; the file now has 18 labels covering 29 occurrences, with `staleLabels: []` and `unlabeledHigh: []`.
- Docs: MCP zero-file behaviour, the four comment placements, dummy naming variants, and renamed assert imports are documented.

## [0.1.2] - 2026-11-22

### Fixed
- `ts/noop-test` analyses `test.runIf(...)`, `test.skipIf(...)` and `test.for(...)` again; the 0.1.1 modifier whitelist skipped them entirely.
- Bare assertion helpers such as `assertEqual`, `assertNotNull` and `assertTruthy` count as assertions again.
- `py/swallowed-exception` scopes explanatory comments to the region between the end of the try body (or the previous handler) and the current handler. A comment inside the try body no longer hides a silent `except: pass`, and an earlier comment no longer excuses a later handler.
- `py/stub-body` skips only exact no-op path segments (`dummy`, `_dummy`, `noop`, `no_op`, `no-op`); `dummy_data/` and genuinely unfinished `shims/` code are reported again.
- Imports under `sys.version_info` / `platform.python_version()` / `six.PY2` guards are ignored, matching the existing `sys.platform` handling.
- `stats.byLanguage` reports `javascript` for `.js`/`.jsx`/`.mjs`/`.cjs` instead of counting them as `tsx`.
- The release workflow skips npm publish and GitHub release with a warning when `NPM_TOKEN` is missing instead of failing the tag run.
- The unified-diff parser no longer leaves an empty line-set entry for a deletion-only hunk.
- Internal cleanup: the pyproject parser no longer shadows the outer `names` variable.

### Changed
- 179 tests, including second-round regression fixtures for `assert-helpers`, `try-comment`, `noop-overmatch`, `pyproject-edge` and `test-call-forms`.
- Benchmark re-run: **29 high-confidence findings across 991,705 lines of CPython, 96.6% labeled precision (28/29), 14/14 seeded defects detected, 0 high findings across 601 JavaScript files.** 19 labels cover 29 high-finding occurrences; stale and unlabeled findings are zero. The corrected comment window surfaced one previously labeled-tp finding in `idlelib/debugger.py`, which was re-added to the labels.
- JSON consumers see a new `byLanguage.javascript` bucket; `.js`/`.jsx` counts no longer inflate `tsx`.
- Docs: symlink counting clarified, host-only module limitation added, README CI snippet pins the release version, benchmark digest marked as a 64-bit truncation.

## [0.1.1] - 2026-11-22

### Fixed
- `.pyi` type stubs and deliberate no-op shim modules (for example `multiprocessing/dummy`) are no longer reported as unfinished stubs.
- `pyproject.toml` parsing now understands `[project.optional-dependencies]`, `[dependency-groups]` (PEP 735, including `include-group`), `[tool.uv] dev-dependencies`, and every `[tool.poetry.group.<name>.dependencies]` group.
- Import-name to distribution-name mapping now covers `docx`, `pptx`, `grpc`, `git`, `nacl`, `jose`, `fitz`, `ldap`, `rest_framework` and others, and resolves dotted prefixes (`google.protobuf`) without mapping every `google.*` import to `protobuf`.
- `ts/noop-test` recognises `node:assert` method assertions (`assert.strictEqual`, `assert.ok`, `assert.deepStrictEqual`, `assert.match`, …), `t.ok`/`t.assert.*`, and no longer mistakes `test.valid.forEach(...)` for a test declaration.
- `py/swallowed-exception` counts explanatory comments between the `try` body and `except`; comment detection now uses real comment nodes instead of scanning for `#`/`//` in strings.
- `conftest.py`, `noxfile.py` and `docs/conf.py` are treated as test/build infrastructure, so their imports are demoted instead of failing CI.
- Imports under `sys.platform` / `platform.system()` guards are ignored (platform-specific modules).
- `confidence: "toString"` (or any other `Object.prototype` key) is rejected instead of silently hiding every finding.
- Scanning zero files exits 2 with a message instead of reporting a clean run.
- `--fail-on medium` (or `low`) no longer acts as a no-op when `--confidence` is higher: the display threshold is lowered so failing findings are visible.
- A `.js`/`.mjs`/`.cjs` file is parsed with the TSX grammar, so JSX in `.js` no longer forces every finding down to `medium`.
- The unified-diff parser tracks hunk state, so a content line such as `++ x;` can no longer be mistaken for a `+++` file header.
- A UTF-8 BOM is stripped before parsing, so line 1 columns are no longer off by one.
- Glob patterns support `{a,b}` alternatives (including nesting), so `**/*.{ts,tsx}` works.
- SARIF artifact URIs are percent-encoded (spaces, `#`, non-ASCII).
- `--write-baseline` records all current findings even when `--diff` is also set.
- A failed grammar load is no longer cached forever, and ignored directories no longer inflate `stats.skipped`.
- `slopgate init` pins the installed version instead of `@latest`, and reports relative paths consistently.

### Changed
- 166 tests, including regression fixtures for every fix above.
- Benchmark re-run after the fixes: **26 high-confidence findings across 991,705 lines of CPython, 96.2% labeled precision (25/26), 14/14 seeded defects detected, 0 high findings across 601 JavaScript files.** The labels now cover every high finding, stale labels are zero, and the results carry a corpus digest so the run can be verified without absolute paths.
- Docs now state that `--diff` and MCP `scan_diff` invoke `git` (and therefore need a sandbox that permits child processes), that labels are per fingerprint and come from a development set, and that the benchmark has no minimum-sample exclusion.

## [0.1.0] - 2026-11-22

### Added
- 14 AST-based rules:
  - Python: `phantom-import`, `noop-test`, `tautological-assert`, `stub-body`, `swallowed-exception`, `dead-branch`, `unreachable`
  - TypeScript/JavaScript: `phantom-import`, `noop-test`, `tautological-assert`, `stub-function`, `swallowed-exception`, `dead-branch`, `unreachable`
- Confidence tiers (`high` / `medium` / `low`) with machine-readable evidence for every finding. Only `high` is shown by default and fails CI.
- Dependency awareness: `pyproject.toml`, `requirements*.txt`, `setup.py`, `setup.cfg`, `Pipfile`, `package.json`, `tsconfig` path aliases, npm workspaces, installed `node_modules`.
- CLI with `pretty`, `json`, `sarif` and `github` output, stable exit codes, and `--fail-on` thresholds.
- `--format github` emits GitHub Actions workflow-command annotations, so findings appear inline on a pull request without code scanning.
- Adoption tools: `--write-baseline` + `.slopgate-baseline.json`, and `--diff <ref>` for pull-request-only scanning.
- Inline suppression: `slopgate-ignore-next-line`, `slopgate-ignore-line`, `slopgate-disable-file` — only honoured inside real comments.
- `slopgate init` writes a config file and a GitHub Actions workflow.
- MCP server (`slopgate mcp`) with `scan_diff`, `scan_path` and `list_rules` tools, so coding agents can lint their own changes before finishing. Respects `.slopgate.json` and the baseline.
- Bundled tree-sitter WASM grammars for Python, TypeScript and TSX; no Python or TypeScript toolchain needed at scan time.
- Reproducible precision benchmark: `scripts/benchmark.mjs`, `benchmark/labels.json`, `benchmark/report.md`.
- Animated terminal demo GIF (`docs/demo.gif`) generated from `scripts/demo-frame.mjs` by `scripts/make-demo-gif.mjs` (optional `sharp` + `gifenc`).
- `scripts/check-links.mjs` verifies every relative markdown link in CI.
- `slopgate path/to/file.py` scans a single file instead of walking its parent directory.
- 136 tests, including negative tests for every rule.

### Changed
- Default `--confidence` is now `high`; medium findings are opt-in.
- Precision pass against 991,705 lines of CPython: high findings reduced from 10,000 to 35 (91.4% labeled precision), 14/14 seeded defects still detected. A second corpus of 601 JavaScript files produces 0 high findings.
- Rules skip test files where the scaffolding is intentional (`dead-branch`, `unreachable`, `stub-body`, `swallowed-exception`, `phantom-import` handles them at medium confidence instead).
- Findings in files with syntax errors are demoted to `medium`.
- `ts/swallowed-exception` reports `medium` by design: empty `catch` is idiomatic JavaScript.
- `ts/stub-function` reports an empty body at `medium`; only an explicit `throw new Error("not implemented")` is `high`. No-op conventions (`noop`, `noOp`, `ignore`) and `@abstract` JSDoc are skipped.
- `ts/phantom-import` ignores URL specifiers (`https://…`), optional `require` calls inside `try`, and asset imports.
- `py/noop-test` is restricted to real test modules and test classes, and lowers confidence for likely helper functions.
- Config, manifests and baselines tolerate a UTF-8 BOM (common on Windows).
- `--diff` handles file names containing spaces or non-ASCII characters, and scans started from a subdirectory of the repository.
- `--diff` rejects refs that look like git options (for example `--output=file`) instead of passing them through.
- `--baseline` records how many findings share a fingerprint, so a newly added identical finding is still reported; older baselines without the count keep working.
- Passing more than one path exits 2 instead of silently scanning only the first one.
- A missing path or an unknown `--rule` id exits 2 with a message instead of silently reporting nothing.
- `slopgate init` writes a four-key config instead of a full dump of defaults.
- The published tarball no longer ships the demo GIF (the README uses an absolute raw URL after `scripts/set-repo.mjs`).
- The CLI accepts an injected output writer (`main(argv, io)`), so tests no longer replace `process.stdout`. Replacing it corrupted Node's test-runner protocol in CI, which made one test fail and hid 16 others.
- An explicitly requested `--baseline` file that does not exist now exits 2 instead of silently disabling the baseline.
- Scanning zero files prints a warning (empty `include` list, wrong path, or everything ignored).
- `slopgate mcp` refuses a root that is not a directory, and `scan_path` refuses symlinks that escape the repository.
- `slopgate init` creates the target directory when it does not exist.

