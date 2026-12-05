import type { FailOn } from '../config.ts';
import type { Confidence } from '../types.ts';
import { FALLBACK_VERSION } from './version.ts';

export const DEFAULT_BASELINE = '.slopgate-baseline.json';
const CONFIDENCES: readonly Confidence[] = ['high', 'medium', 'low'];
const FAIL_ON: readonly FailOn[] = ['high', 'medium', 'low', 'none'];
const FORMATS = ['pretty', 'json', 'sarif', 'github'] as const;
type Format = (typeof FORMATS)[number];

export interface Options {
  command: 'scan' | 'rules' | 'init' | 'help' | 'version' | 'mcp';
  paths: string[];
  format: Format;
  confidence: Confidence | undefined;
  failOn: FailOn | undefined;
  baseline: string | undefined;
  writeBaseline: string | undefined;
  diff: string | undefined;
  include: string[];
  exclude: string[];
  rules: string[];
  color: boolean;
  quiet: boolean;
  verbose: boolean;
  force: boolean;
  strict: boolean;
  fix: boolean;
  fixDryRun: boolean;
}

export const helpText = (version: string = FALLBACK_VERSION): string => `slopgate ${version} — the slop gate for AI-written code

Usage:
  slopgate [path] [options]                scan a directory or file (default: .)
  slopgate rules                           list every rule
  slopgate mcp [path]                      run as an MCP server on stdio
  slopgate init [--strict]                 add config + GitHub Action
  slopgate --version | --help

Options:
  --format <pretty|json|sarif|github>  output format (default: pretty)
  --confidence <high|medium|low> minimum confidence to show (default: high)
  --fail-on <high|medium|low|none> minimum confidence that fails the run (default: high)
  --baseline [path]              findings file to ignore (default: ${DEFAULT_BASELINE} at the repo root)
  --write-baseline [path]        record current findings as the baseline, then exit 0
  --diff [ref]                   only report findings on lines changed since ref (default: HEAD)
  --include <glob>               extra include pattern (repeatable)
  --exclude <glob>               extra exclude pattern (repeatable)
  --rule <id>                    only run this rule (repeatable)
  --no-color                     disable ANSI colors
  --quiet                        only print the summary
  --verbose                      print config, include, baseline and diff details
  --force                        overwrite files in \`init\`
  --strict                       \`init\`: medium confidence + fail-on medium
  --fix                          apply safe fixes (currently unreachable code)
  --fix-dry-run                  show safe fixes without writing files
  -h, --help                     show this help
  -V, --version                  print the version

Exit codes:
  0  no findings at or above --fail-on
  1  findings at or above --fail-on
  2  usage or configuration error

Suppression:
  # slopgate-ignore-next-line py/noop-test
  // slopgate-ignore-line ts/stub-function
  # slopgate-disable-file

MCP (for coding agents):
  slopgate mcp
  {"mcpServers":{"slopgate":{"command":"npx","args":["-y","@voidh4x0r/slopgate","mcp"]}}}

Docs: https://github.com/VoidH4x0r/slopgate
`;

function defaultOptions(): Options {
  return {
    command: 'scan',
    paths: [],
    format: 'pretty',
    confidence: undefined,
    failOn: undefined,
    baseline: undefined,
    writeBaseline: undefined,
    diff: undefined,
    include: [],
    exclude: [],
    rules: [],
    color: true,
    quiet: false,
    verbose: false,
    force: false,
    strict: false,
    fix: false,
    fixDryRun: false,
  };
}

const VALUE_FLAGS = new Set([
  'format',
  'confidence',
  'fail-on',
  'baseline',
  'write-baseline',
  'diff',
  'include',
  'exclude',
  'rule',
  'paths',
]);

/** `--diff` is the only value flag whose value is optional. */
const OPTIONAL_VALUE_FLAGS = new Set(['diff', 'baseline', 'write-baseline']);

export function parseArgs(argv: readonly string[]): { options: Options; error?: string } {
  const options = defaultOptions();

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index] ?? '';
    if (token === '--') {
      options.paths.push(...argv.slice(index + 1));
      break;
    }
    if (!token.startsWith('-')) {
      if (options.command === 'scan' && options.paths.length === 0 && ['scan', 'rules', 'init', 'mcp', 'help'].includes(token)) {
        options.command = token as Options['command'];
        continue;
      }
      options.paths.push(token);
      continue;
    }

    if (token === '-h' || token === '--help') {
      options.command = 'help';
      continue;
    }
    if (token === '-V' || token === '--version') {
      options.command = 'version';
      continue;
    }
    if (token === '--no-color') {
      options.color = false;
      continue;
    }
    if (token === '--color') {
      options.color = true;
      continue;
    }
    if (token === '--quiet') {
      options.quiet = true;
      continue;
    }
    if (token === '--verbose') {
      options.verbose = true;
      continue;
    }
    if (token === '--force') {
      options.force = true;
      continue;
    }
    if (token === '--fix') {
      options.fix = true;
      continue;
    }
    if (token === '--fix-dry-run') {
      options.fixDryRun = true;
      continue;
    }
    if (token === '--strict') {
      options.strict = true;
      continue;
    }

    const equals = token.indexOf('=');
    const rawName = (equals === -1 ? token : token.slice(0, equals)).replace(/^--?/, '');
    if (!VALUE_FLAGS.has(rawName)) return { options, error: `unknown option: ${token}` };

    let value: string | undefined;
    if (equals !== -1) {
      value = token.slice(equals + 1);
    } else {
      const next = argv[index + 1];
      if (next !== undefined && !next.startsWith('-')) {
        value = next;
        index += 1;
      } else if (!OPTIONAL_VALUE_FLAGS.has(rawName)) {
        return { options, error: `option --${rawName} needs a value` };
      }
    }

    switch (rawName) {
      case 'format':
        if (!value || !FORMATS.includes(value as Format)) {
          return { options, error: `--format must be one of ${FORMATS.join(', ')}` };
        }
        options.format = value as Format;
        break;
      case 'confidence':
        if (!value || !CONFIDENCES.includes(value as Confidence)) {
          return { options, error: `--confidence must be one of ${CONFIDENCES.join(', ')}` };
        }
        options.confidence = value as Confidence;
        break;
      case 'fail-on':
        if (!value || !FAIL_ON.includes(value as FailOn)) {
          return { options, error: `--fail-on must be one of ${FAIL_ON.join(', ')}` };
        }
        options.failOn = value as FailOn;
        break;
      case 'baseline':
        if (value === '') return { options, error: 'option --baseline needs a non-empty path' };
        options.baseline = value ?? DEFAULT_BASELINE;
        break;
      case 'write-baseline':
        if (value === '') return { options, error: 'option --write-baseline needs a non-empty path' };
        options.writeBaseline = value ?? DEFAULT_BASELINE;
        break;
      case 'diff':
        options.diff = value && value.length > 0 ? value : 'HEAD';
        break;
      case 'include':
        if (value === undefined || value === '') {
          return { options, error: 'option --include needs a value' };
        }
        options.include.push(value);
        break;
      case 'exclude':
        if (value === undefined || value === '') {
          return { options, error: 'option --exclude needs a value' };
        }
        options.exclude.push(value);
        break;
      case 'rule':
        if (value === undefined || value === '') {
          return { options, error: 'option --rule needs a value' };
        }
        options.rules.push(value);
        break;
      default:
        break;
    }
  }

  if (options.fix && options.fixDryRun) {
    return { options, error: '--fix and --fix-dry-run cannot be combined' };
  }
  if ((options.fix || options.fixDryRun) && options.writeBaseline !== undefined) {
    return { options, error: '--fix cannot be combined with --write-baseline' };
  }

  return { options };
}
