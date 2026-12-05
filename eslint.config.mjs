import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      'dist/**',
      'node_modules/**',
      'fixtures/**',
      'benchmark/**',
      'packages/*/node_modules/**',
      'packages/*/dist/**',
      'packages/*/out/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  // Dependency direction, the same layering `npm run check:imports` enforces
  // from `scripts/check-import-direction.mjs`. The script resolves the
  // specifier against the file system and reports cycles; ESLint matches the
  // specifier as written, so an edge the script cannot resolve yet still fails
  // here. Both lists describe the layering that exists today: a failure is a new
  // edge, not a style fix. Later blocks win for the files they match, so the
  // general rule comes first and the narrower ones after it.
  {
    files: ['src/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['**/test/**', '**/scripts/**', '**/dist/**', '**/packages/**'],
              message:
                'The published package must not import its own tests, build scripts, build output or another package in the repository.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['src/rules/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['**/cli.ts', '**/cli/**', '**/mcp.ts', '**/engine.ts', '**/projects.ts', '**/reporters/**'],
              message:
                'A rule receives everything through RuleContext. Importing the CLI, the MCP server, the engine, the project registry or a reporter makes the leaf depend on its caller; read the value from ctx, or move the helper into src/deps/.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['src/reporters/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['**/cli.ts', '**/cli/**', '**/mcp.ts', '**/engine.ts'],
              message:
                'A reporter is a pure function of the scan result. Take the data as a parameter instead of importing the entry points or the engine.',
            },
          ],
        },
      ],
    },
  },
  {
    // Last among the src blocks, so it wins for these two files: relative
    // imports are forbidden except the pair importing each other. A bare
    // package name (`web-tree-sitter`) is not a module in this tree and stays
    // allowed, exactly as `check-import-direction.mjs` treats it.
    files: ['src/types.ts', 'src/ast.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '^(?!\\./(?:types|ast)\\.ts$)\\.{1,2}/',
              message:
                'src/types.ts and src/ast.ts are the shared vocabulary: they may only import each other. If they import another module, every rule inherits that dependency.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['packages/slopgate-vscode/**/*.{ts,mts}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['**/src/**'],
              message:
                "The extension consumes the published package API. Import from 'slopgate' instead of reaching into the source tree.",
            },
          ],
        },
      ],
    },
  },
  {
    // The self-built guard scripts are plain ESM run by Node, not bundled.
    // Node's globals are listed by hand: a new one has to be added on purpose
    // rather than silently accepted.
    files: ['scripts/**/*.mjs', 'test/**/*.mjs'],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'module',
      globals: {
        process: 'readonly',
        console: 'readonly',
        performance: 'readonly',
        fetch: 'readonly',
        AbortSignal: 'readonly',
        URL: 'readonly',
        URLSearchParams: 'readonly',
        TextDecoder: 'readonly',
        TextEncoder: 'readonly',
        Buffer: 'readonly',
        setTimeout: 'readonly',
        clearTimeout: 'readonly',
        setInterval: 'readonly',
        clearInterval: 'readonly',
        queueMicrotask: 'readonly',
        structuredClone: 'readonly',
      },
    },
  },
);
