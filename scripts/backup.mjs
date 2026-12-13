// PowerShell users can also run this directly with node scripts/backup.mjs [project].
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { runtimeDir } from "./runtime.mjs";

const root = fileURLToPath(new URL("../",import.meta.url));
export function docker(args, input, encoding="utf8") {
  return execFileSync("docker",args,{
    cwd:root, stdio:["pipe","pipe","pipe"], input, encoding,
    maxBuffer:256*1024*1024, windowsHide:true,
  });
}
function check(project) {
  if (!/^werewolf(?:-[a-z0-9]+)?$/.test(project)) throw Error("Invalid project");
  const label=docker(["inspect","--format",'{{index .Config.Labels "com.docker.compose.project"}}',project+"-db-1"]);
  if (label.trim()!==project) throw Error("Unexpected database");
}
export function backup(project) {
  check(project);
  const dir=runtimeDir(project,"backups");
  mkdirSync(dir,{recursive:true,mode:0o700});
  const start=Date.now();
  const archive=docker(["exec",project+"-db-1","pg_dump","-U","postgres","-Fc","werewolf"],undefined,null);
  if (archive.toString("ascii",0,5)!=="PGDMP") throw Error("Invalid dump");
  const file=resolve(dir,start+".dump");
  writeFileSync(file,archive,{mode:0o600,flag:"wx"});
  console.log("archive",start,"bytes",statSync(file).size,"ms",Date.now()-start);
  return file;
}
// Caller must start a new disposable project, with only its initialized DB running.
export function restoreEmpty(project,file) {
  if (!/^werewolf-testrestore[a-z0-9]+$/.test(project)) throw Error("Restore to fresh test databases only");
  check(project);
  const name=project+"-db-1";
  const query = input => docker(["exec","-i",name,"psql","-XqAt","-v","ON_ERROR_STOP=1","-U","postgres","-d","werewolf"],input).trim();
  if(query("SELECT count(*) FROM pg_tables WHERE schemaname='public'")!=="0") throw Error("Target is not empty");
  // Disable both roles before loading any authority. A restore or scrub failure leaves them disabled.
  query("REVOKE CONNECT ON DATABASE werewolf FROM PUBLIC, wolf_app, wolf_schema");
  if (query("SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND backend_type='client backend'")!=="0") {
    throw Error("Restore requires an offline database");
  }
  const start=Date.now();
  docker(["exec","-i",name,"pg_restore","-U","postgres","--single-transaction","--exit-on-error","-d","werewolf"],readFileSync(file));
  const restored=Date.now();
  // No apps can connect while old authority is dropped. Do not restore browser access to a signup.
  query(`BEGIN;
    DELETE FROM spring_session;
    DELETE FROM login_grant;
    DELETE FROM guest_account;
    DELETE FROM guest_visit;
    DELETE FROM guest_browser;
    DELETE FROM auth_attempt;
    GRANT CONNECT ON DATABASE werewolf TO wolf_app, wolf_schema;
    COMMIT;`);
  console.log("restore ms",restored-start,"revocation ms",Date.now()-restored);
  return query;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { backup(process.argv[2] || "werewolf"); }
  catch { console.error("Backup failed. Check the local DB, output size and file permissions."); process.exitCode=1; }
}
