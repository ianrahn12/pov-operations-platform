import { randomUUID } from "node:crypto";
import {
  closeSync,
  constants,
  lstatSync,
  openSync,
  readFileSync,
  realpathSync,
  statSync,
  unlinkSync,
  writeSync,
  fsyncSync,
} from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import type { HostedDemoConfig } from "../config.ts";

export class PersistentStorageError extends Error {}

function mountedDirectories() {
  if (process.platform !== "linux")
    throw new PersistentStorageError(
      "Hosted persistence requires a verified Linux volume mount.",
    );
  return readFileSync("/proc/self/mountinfo", "utf8")
    .split("\n")
    .flatMap((line) => {
      const path = line.split(" ")[4];
      return path
        ? [
            path.replace(/\\([0-7]{3})/g, (_match, octal: string) =>
              String.fromCharCode(Number.parseInt(octal, 8)),
            ),
          ]
        : [];
    });
}

export function verifyPersistentStorage(
  config: HostedDemoConfig,
  databasePath: string,
  readMounts: () => readonly string[] = mountedDirectories,
) {
  let probe: string | undefined;
  let fd: number | undefined;
  try {
    const mount = realpathSync(config.persistentDirectory);
    if (
      !statSync(mount).isDirectory() ||
      mount !== realpathSync(config.platformMountPath) ||
      resolve(config.persistentDirectory) !== mount ||
      resolve(config.platformMountPath) !== mount ||
      !readMounts().some((path) => resolve(path) === mount) ||
      resolve(mount, "..") === mount
    )
      throw new Error("unverified_mount");
    const parent = realpathSync(dirname(databasePath));
    const child = relative(mount, resolve(databasePath));
    if (
      !isAbsolute(databasePath) ||
      !child ||
      child === ".." ||
      child.startsWith(`..${sep}`) ||
      isAbsolute(child) ||
      (parent !== mount && !parent.startsWith(mount + sep)) ||
      resolve(dirname(databasePath)) !== parent
    )
      throw new Error("database_outside_mount");
    try {
      if (
        !lstatSync(databasePath).isFile() ||
        realpathSync(databasePath) !== resolve(databasePath)
      )
        throw new Error("invalid_database_file");
    } catch (error) {
      if (
        !(error instanceof Error && "code" in error && error.code === "ENOENT")
      )
        throw error;
    }
    probe = resolve(parent, `.pov-write-probe-${randomUUID()}`);
    fd = openSync(
      probe,
      constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY,
      0o600,
    );
    writeSync(fd, "pov-persistence-check");
    fsyncSync(fd);
    closeSync(fd);
    fd = undefined;
    unlinkSync(probe);
    probe = undefined;
  } catch {
    throw new PersistentStorageError(
      "Hosted persistent storage is unavailable or DB_PATH is outside its verified mount.",
    );
  } finally {
    if (fd !== undefined) closeSync(fd);
    if (probe) {
      try {
        unlinkSync(probe);
      } catch {
        /* The failed probe must never permit startup. */
      }
    }
  }
}
