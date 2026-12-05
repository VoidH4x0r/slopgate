import { main } from '../src/cli.ts';

interface CliResult {
  status: number;
  stdout: string;
  stderr: string;
}

/**
 * Runs the CLI in-process with an injected output collector. Never patches
 * process.stdout: Node's test runner uses stdout for its own protocol when
 * test files run in separate processes (the default), and capturing it there
 * corrupts the report.
 */
async function run(args: readonly string[], cwd = process.cwd()): Promise<CliResult> {
  const stdoutChunks: string[] = [];
  const stderrChunks: string[] = [];
  const status = await main(args, {
    out: (text) => {
      stdoutChunks.push(text);
    },
    err: (text) => {
      stderrChunks.push(text);
    },
    isTTY: false,
    cwd,
  });
  return { status, stdout: stdoutChunks.join(''), stderr: stderrChunks.join('') };
}

export { run };
export type { CliResult };
