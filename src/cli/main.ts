import { stat } from 'node:fs/promises';
import * as path from 'node:path';
import { serveMcp } from '../mcp.ts';
import { ALL_RULE_METAS } from '../rules/index.ts';
import { helpText, parseArgs, type Options } from './args.ts';
import { type CliIo, defaultIo, warn, writeOut } from './io.ts';
import { runInit } from './init.ts';
import { runScan } from './scan.ts';
import { readVersion } from './version.ts';

async function runRules(options: Options, io: CliIo): Promise<number> {
  const rows = ALL_RULE_METAS.map((meta) => ({
    id: meta.id,
    severity: meta.severity,
    confidence: meta.confidence,
    languages: meta.languages.join(','),
    title: meta.title,
  }));
  const idWidth = Math.max(...rows.map((row) => row.id.length), 2);
  const sevWidth = Math.max(...rows.map((row) => row.severity.length), 8);
  const confWidth = Math.max(...rows.map((row) => row.confidence.length), 10);
  const langWidth = Math.max(...rows.map((row) => row.languages.length), 9);
  writeOut(
    io,
    `\n${'id'.padEnd(idWidth)}  ${'severity'.padEnd(sevWidth)}  ${'confidence'.padEnd(confWidth)}  ${'languages'.padEnd(langWidth)}  title\n`,
  );
  for (const row of rows) {
    writeOut(
      io,
      `${row.id.padEnd(idWidth)}  ${row.severity.padEnd(sevWidth)}  ${row.confidence.padEnd(confWidth)}  ${row.languages.padEnd(langWidth)}  ${row.title}\n`,
    );
  }
  writeOut(io, '');
  void options;
  return 0;
}

async function runMcp(options: Options, cwd: string): Promise<number> {
  const root = path.resolve(cwd, options.paths[0] ?? '.');
  const info = await stat(root).catch(() => undefined);
  if (!info?.isDirectory()) {
    throw new Error(`MCP root is not a directory: ${root}`);
  }
  await serveMcp(root, await readVersion());
  return 0;
}

export async function main(argv: readonly string[], io: CliIo = defaultIo()): Promise<number> {
  const version = await readVersion();
  const { options, error } = parseArgs(argv);
  if (error) {
    io.err(`slopgate: ${error}\n\n${helpText(version)}`);
    return 2;
  }
  if (options.strict && options.command !== 'init' && options.command !== 'help' && options.command !== 'version') {
    warn(io, options, '--strict only affects `init`; use `--confidence medium` for scans');
  }

  try {
    switch (options.command) {
      case 'help':
        writeOut(io, helpText(version));
        return 0;
      case 'version':
        writeOut(io, version);
        return 0;
      case 'rules':
        return await runRules(options, io);
      case 'init':
        return await runInit(options, io, version);
      case 'mcp':
        return await runMcp(options, io.cwd);
      case 'scan':
        return await runScan(options, io);
      default:
        io.err(`slopgate: unknown command\n\n${helpText(version)}`);
        return 2;
    }
  } catch (caught) {
    io.err(`slopgate: ${(caught as Error).message}\n`);
    return 2;
  }
}
