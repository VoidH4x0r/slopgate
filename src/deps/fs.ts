import { readdir, readFile, stat } from 'node:fs/promises';
import type { Dirent } from 'node:fs';

/**
 * Filesystem reads for the manifest loaders. A missing file, an unreadable
 * directory and a broken manifest are ordinary states here, not errors.
 */

export async function exists(p: string): Promise<boolean> {
  try {
    await stat(p);
    return true;
  } catch {
    return false;
  }
}

export async function readIfExists(p: string): Promise<string | undefined> {
  try {
    const text = await readFile(p, 'utf8');
    return text.replace(/^\uFEFF/, '');
  } catch {
    return undefined;
  }
}

/** Parse JSON without turning a broken manifest into a crash. */
export function tryParseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

export async function readDirSafe(dir: string): Promise<Dirent[] | undefined> {
  try {
    return await readdir(dir, { withFileTypes: true });
  } catch {
    return undefined;
  }
}
