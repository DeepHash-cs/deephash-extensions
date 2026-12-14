import fs from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * True when the module at `importMetaUrl` is the program node was started with.
 *
 * npm and npx start a package's bin through a symlink (node_modules/.bin/<name>), so process.argv[1] is the
 * link while import.meta.url is the real file. Both are compared as real paths.
 */
export function isMainModule(importMetaUrl, argv1 = process.argv[1]) {
  if (!argv1) return false;
  try {
    return fs.realpathSync(argv1) === fs.realpathSync(fileURLToPath(importMetaUrl));
  } catch {
    return false;
  }
}
