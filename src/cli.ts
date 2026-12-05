#!/usr/bin/env node
import { realpath } from 'node:fs/promises';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { defaultIo } from './cli/io.ts';
import { main } from './cli/main.ts';

export type { CliIo } from './cli/io.ts';
export { defaultIo, main };

const entry = process.argv[1];
if (entry !== undefined) {
  try {
    const [realEntry, self] = await Promise.all([realpath(entry), realpath(fileURLToPath(import.meta.url))]);
    if (realEntry === self) {
      process.exitCode = await main(process.argv.slice(2), defaultIo());
    }
  } catch (error) {
    if (process.env.SLOPGATE_DEBUG) {
      process.stderr.write(`slopgate: entry-point detection failed: ${(error as Error).message}\n`);
    }
    // Imported from another module (or a path we cannot resolve): stay silent.
  }
}
