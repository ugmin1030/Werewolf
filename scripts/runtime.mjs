import { existsSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const repository = fileURLToPath(new URL("../", import.meta.url));
function physical(dir) {
  // Resolve junctions in existing parents even before the first launch.
  if (existsSync(dir)) return realpathSync(dir);
  if (dirname(dir) === dir) throw Error("Missing runtime drive");
  return join(physical(dirname(dir)), basename(dir));
}
function contains(parent, child) {
  const path = relative(physical(parent), child);
  return !isAbsolute(path) && path !== ".." && !path.startsWith(".." + sep);
}

/** A private, unsynchronised, user-owned base must be chosen on this machine. */
export function runtimeDir(project, child = "") {
  if (!/^werewolf(?:-[a-z0-9]+)?$/.test(project)) throw Error("Invalid project");
  const env = process.env;
  const base = env.WEREWOLF_HOME || (process.platform === "win32"
    ? env.LOCALAPPDATA && join(env.LOCALAPPDATA, "Werewolf")
    : env.HOME && join(env.XDG_STATE_HOME || join(env.HOME, ".local", "state"), "werewolf"));
  if (!base || !isAbsolute(base) || /^[/\\]{2}/.test(base)) throw Error("Choose an absolute local WEREWOLF_HOME");
  const dir = physical(join(base, project, child));
  if (!contains(join(base, project), dir) ||
      dir.split(sep).some(part => /^OneDrive(?:$| - )/i.test(part)) ||
      [repository, env.OneDrive, env.OneDriveConsumer, env.OneDriveCommercial]
        .some(root => root && contains(root, dir))) {
    throw Error("Choose storage outside the repository and OneDrive");
  }
  return dir;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { console.log(runtimeDir(process.argv[2])); }
  catch { console.error("Invalid private runtime directory or project"); process.exitCode = 1; }
}
