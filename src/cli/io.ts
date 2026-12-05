import process from 'node:process';
import type { Options } from './args.ts';

export interface CliIo {
  out(text: string): void;
  err(text: string): void;
  isTTY: boolean;
  /** Working directory for relative paths; injectable so tests avoid chdir. */
  cwd: string;
}

/** Real process streams. Tests pass their own collector instead. */
export function defaultIo(): CliIo {
  return {
    out: (text) => process.stdout.write(text),
    err: (text) => process.stderr.write(text),
    isTTY: process.stdout.isTTY === true,
    cwd: process.cwd(),
  };
}

export function writeOut(io: CliIo, text: string): void {
  io.out(text.endsWith('\n') ? text : text + '\n');
}

export function warn(io: CliIo, options: Options, message: string): void {
  if (!options.quiet) io.err(`slopgate: ${message}\n`);
}
