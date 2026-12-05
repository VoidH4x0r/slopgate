# Contributing

Thanks for taking the time. This project has one rule above all others: **a finding must be worth a human's attention.** A new rule that produces one false positive per hundred true positives is a net negative, no matter how clever it is.

## Setup

```bash
git clone https://github.com/VoidH4x0r/slopgate
cd slopgate
npm install
npm test               # the full suite; test:sandbox skips the one git-diff integration test
npm run test:coverage  # the same suite with line 95 / branch 85 / function 92 thresholds
npm run typecheck
npm run lint           # ESLint 10 + typescript-eslint over src/, test/, scripts/ and the extension
npm run verify         # hygiene + typecheck + links + docs claims + imports + lint + coverage + build + self-scan + package check
npm run build      # emits dist/ used by the published package
```

Node **23.6+** is required to run the test suite from source (native TypeScript execution). On Node 22.8–23.5 the same suite works if you also pass `--experimental-strip-types`. The published CLI itself supports Node 20+. The CI `runtime` jobs run it on Node 20 and 22, but the source test suite only runs on Node 24.

Two TypeScript compilers are installed on purpose. TypeScript 7 is the native compiler and ships no JavaScript API, which `typescript-eslint` needs, so `package.json` aliases `@typescript/typescript6` to the `typescript` name and the native compiler to `typescript7`. `tsc` (TypeScript 7) does `typecheck` and `build`; `npm run typecheck:compat` runs the 6.0 compiler over the same tree. Do not remove either alias without checking that `npm run lint` still starts.

If you are running inside a sandbox that blocks child processes (some agent harnesses do), use:

```bash
npm run test:sandbox
```

It runs the same files with `--test-isolation=none`, in a single process.

## Architecture

```
src/
  cli.ts            entry point: shebang, self-execution guard, re-exports
  cli/
    args.ts         flags, Options, help text, parseArgs
    io.ts           CliIo, defaultIo, writeOut, warn
    version.ts      the package.json version, with a fallback
    init.ts         `slopgate init`: .slopgate.json + GitHub Action
    scan.ts         the scan pipeline: roots, baseline, diff, output, exit code
    main.ts         command dispatch and exit code
  engine.ts         file discovery → parse → run rules → filter → sort
  parser.ts         tree-sitter runtime + bundled grammars (WASM)
  ast.ts            the non-null AST shape every rule sees
  files.ts          walking, ignore defaults, glob matcher
  deps/             dependency manifests and the project-root walk
    fs.ts           exists / readIfExists / readDirSafe / tryParseJson
    paths.ts        project markers, isProjectDir, resolveProjectRoot
    python.ts       pyproject/requirements/lockfile parsing, PythonDeps
    go.ts           go.mod / go.work parsing, GoDeps
    rust.ts         Cargo.toml parsing, RustDeps
    node.ts         tsconfig aliases, workspaces, Node lockfiles
    project.ts      loadProjectDeps — all four languages at once
  projects.ts       lazy per-file project registry + local-module index
  index.ts          stable public API surface (scanProject, config, rule metadata)
  config.ts         .slopgate.json schema and defaults
  mcp.ts            Model Context Protocol server (stdio, JSON-RPC)
  suppress.ts       slopgate-ignore-* directives
  baseline.ts       stable fingerprints for "new findings only"
  diff.ts           git diff → changed lines
  rules/
    python/         Python file rules
      imports.ts    import resolution behind py/phantom-import
      tests.ts      py/noop-test and py/tautological-assert
      bodies.ts     py/stub-body, py/swallowed-exception, py/dead-branch, py/unreachable
      index.ts      the rule list, in reporting order
    typescript/     TS/JS file rules
      imports.ts    specifier handling behind ts/phantom-import
      assertions.ts node:assert recognition shared by the test rules
      tests.ts      ts/noop-test and ts/tautological-assert
      bodies.ts     ts/stub-function, ts/swallowed-exception, ts/dead-branch, ts/unreachable
      index.ts      the rule list, in reporting order
    go.ts            Go file rules
    rust.ts          Rust file rules
    duplicates.ts   cross-file duplicate-block rules
    fixes.ts        safe statement-deletion edits
    helpers.ts      shared AST utilities
  fix.ts            atomic safe-fix writer
  reporters/        pretty, json, sarif, github annotations
schema/            JSON schema for config and scan output
grammars/           bundled tree-sitter WASM (python, typescript, tsx, go, rust)
fixtures/           small repositories used by the integration tests
```

## Adding a rule

1. Add the rule to `src/rules/python/`, `src/rules/typescript/`, `src/rules/go.ts` or `src/rules/rust.ts`. Cross-file rules use the `ProjectRule` API in `src/rules/duplicates.ts` and must be registered in `PROJECT_RULES` in `src/rules/index.ts`; `ALL_RULE_METAS` must include every rule for `slopgate rules`, config validation and SARIF.

```ts
const noReturnValue: Rule = {
  meta: {
    id: 'py/no-return-value',
    title: 'Function returns nothing',
    summary: 'One sentence explaining what this catches and why it matters.',
    severity: 'warning',
    confidence: 'high',      // see the policy below
    languages: ['python'],
    tags: ['completeness'],
  },
  run(ctx) {
    if (ctx.language !== 'python') return [];
    const drafts: RuleDraft[] = [];
    // walk ctx.root, push drafts
    return drafts;
  },
};
```

2. Register it in the exported array at the bottom of the file.
3. Add **both** a positive and a negative test to the matching file — `test/rules-python-imports.test.ts`, `test/rules-python-tests.test.ts` or `test/rules-python-bodies.test.ts` for Python, `test/rules-typescript.test.ts` for TypeScript. The negative test is the important one.
4. Document it in `docs/rules.md` with a bad example and a good example.
5. If it changes the demo output, update the table in `README.md`.

## Confidence policy

| Level | Use it when |
| --- | --- |
| `high` | The finding states a verifiable fact ("this package is not in the manifest", "this test has no assertion"). A reviewer can confirm it in one glance. |
| `medium` | The fact holds but intent may explain it ("empty catch with a comment", "installed but undeclared dependency"). |
| `low` | You are pattern-matching on style. If you are not sure, do not ship the rule. |

Never raise confidence to make a rule more visible. Lower it, or drop the rule.

## Encoding

Every text file is UTF-8 without a BOM. English docs are the default and may only contain the typographic characters in `scripts/encoding-policy.json`; translations live under `docs/zh/` or use a `.zh*.md` suffix. Run:

```bash
npm run check:encoding
```

See [docs/encoding.md](docs/encoding.md) for the incident analysis, the whitelist policy, and the recovery procedure.

## Repository hygiene

Never commit credentials, personal absolute paths, local release tarballs, `.vsix` packages or TypeScript build caches. The publish surface is the Git index, not your working tree, so an ignored artifact is safe only as long as it stays ignored and is never force-added.

Before committing:

```bash
git status --ignored
git diff --cached --name-only
npm run check:hygiene
```

`npm run check:hygiene` scans tracked files for private-key blocks, common token shapes and absolute home paths. It is deliberately high-signal; it is not a replacement for a dedicated secret scanner. If it flags a real credential, rotate the credential first, then follow [SECURITY.md](SECURITY.md).

## Tests

- Tests must not touch the network and must not spawn processes; they run in-process in milliseconds.
- CLI tests pass an output collector to `main(argv, io)`; never replace `process.stdout` / `process.stderr`, because Node's test runner uses them for its own protocol when test files run in separate processes.
- Use `runRule(ruleId, source, language, deps)` for unit tests and `scanFixture(name)` for integration tests.
- MCP tools are tested by calling `createMcpServer({...}).handle(line)` with injected `scan`/`diff` functions — see `test/mcp-protocol.test.ts`, `test/mcp-tools.test.ts` and `test/mcp-project.test.ts`, which share `test/mcp-helpers.ts`.
- Fixtures live in `fixtures/`; a fixture is a miniature repository with manifests, not just source files.

## Pull requests

- One rule per PR.
- Every rule has a negative test.
- `npm test` and `npm run typecheck` pass, and `node scripts/check-links.mjs` reports no broken links.
- No new runtime dependency without a discussion in an issue first — the offline, no-subprocess-during-scan design is a feature (`git` is only invoked by `--diff` and the MCP `scan_diff` tool).
- Update `CHANGELOG.md`.

## Regenerating the demo GIF

```bash
npm install --no-save sharp gifenc opentype.js
npm run demo:gif          # writes docs/demo.gif and docs/demo-preview.png
```

`sharp`, `gifenc` and `opentype.js` are optional: contributors never need them, and the generated GIF is committed. The text is vectorised with a monospace TTF; the script uses Consolas on Windows and DejaVu Sans Mono on Linux, or the path in `SLOPGATE_DEMO_FONT`.

## Reporting false positives

Open an issue with the smallest source snippet that reproduces it and the rule id. False-positive reports are the most valuable contribution this project can receive; they feed the benchmark.
