// This rehearsal exclusively creates and retires a new, randomly named project.
import { writeFileSync, unlinkSync } from "node:fs";
import { Client, sql, project, agent } from "./client.mjs";
import { runtimeDir } from "../../scripts/runtime.mjs";
import { backup, restoreEmpty, docker } from "../../scripts/backup.mjs";
import { randomUUID, randomBytes } from "node:crypto";
import { Agent } from "node:https";
import { spawn } from "node:child_process";
import { once } from "node:events";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";

const target="werewolf-testrestore"+randomBytes(6).toString("hex");
const localImage="werewolf-local:"+target;
process.env.UPSTREAMS="app-a:8080";
const compose = (...args)=>docker(["compose","-p",target,"--env-file",runtimeDir(project,"runtime.env"),...args]);
const fingerprint=`SELECT concat_ws('|',
 (SELECT max(version::int) FROM flyway_schema_history WHERE success),
 (SELECT count(*) FROM member_account),
 (SELECT count(*) FROM infection),
 (SELECT count(*) FROM registration),
 (SELECT count(*) FROM activity_click JOIN activity_owner USING(owner_id) WHERE member_id IS NOT NULL),
 (SELECT count(*) FROM diary_entry JOIN activity_owner USING(owner_id) WHERE member_id IS NOT NULL),
 (SELECT sum(score) FROM activity_owner WHERE member_id IS NOT NULL)),
 (SELECT md5(string_agg(row_to_json(m)::text,',' ORDER BY member_id)) FROM member_account m),
 (SELECT md5(string_agg(row_to_json(i)::text,',' ORDER BY member_id)) FROM infection i),
 (SELECT md5(string_agg(row_to_json(r)::text,',' ORDER BY member_id)) FROM registration r),
 (SELECT md5(string_agg(row_to_json(f)::text,',' ORDER BY installed_rank)) FROM flyway_schema_history f),
 (SELECT md5(string_agg(row_to_json(o)::text,',' ORDER BY owner_id)) FROM activity_owner o WHERE member_id IS NOT NULL),
 (SELECT md5(string_agg(row_to_json(c)::text,',' ORDER BY owner_id,c.revision))
  FROM activity_click c JOIN activity_owner USING(owner_id) WHERE member_id IS NOT NULL),
 (SELECT md5(string_agg(row_to_json(d)::text,',' ORDER BY owner_id,d.revision))
  FROM diary_entry d JOIN activity_owner USING(owner_id) WHERE member_id IS NOT NULL)`;
const fresh = () => ({requestId:randomUUID(),nickname:"복구"+randomUUID().slice(0,8),password:randomBytes(20).toString("hex")});
let bridge, tls, owned=false, tagged=false;
let stage="preparation";
try {
  const member=new Client(), guest=new Client(), account=fresh();
  const start=await member.visit();
  const click={requestId:randomUUID(),actor:start.actor};
  await member.call("/api/clicks",click);
  await member.call("/api/register",account);
  const profile=await member.state();
  const follower=new Client();
  await follower.visit(profile.invitation);
  await follower.call("/api/register",fresh());
  const transient=await guest.visit();
  await guest.call("/api/clicks",{requestId:randomUUID(),actor:transient.actor});
  assert.ok(Number(sql("SELECT count(*) FROM activity_owner WHERE guest_id IS NOT NULL AND revision>0"))>0);
  stage="source checksum";
  const prior=sql(fingerprint);
  stage="dump";
  const file=backup(project);
  console.log("schema|members|infection|signup|clicks|diary|score",prior.split("|").slice(0,7).join("|"));
  stage="isolation";
  assert.ok(!docker(["volume","ls","-q","--filter","name="+target]).trim());
  assert.ok(!docker(["ps","-aq","--filter","name="+target]).trim());
  docker(["image","tag","werewolf-local:"+project,localImage]);
  tagged=true;
  owned=true;
  compose("up","-d","--wait","--wait-timeout","160","db");
  stage="revocation failure";
  // A real incomplete archive makes the final scrub statement fail after pg_restore succeeds.
  const bad=runtimeDir(project,"backups/incomplete-"+randomUUID()+".dump");
  writeFileSync(bad,docker(["exec",project+"-db-1","pg_dump","-U","postgres","-Fc","-T","auth_attempt","werewolf"],undefined,null),
    {mode:0o600,flag:"wx"});
  try { assert.throws(()=>restoreEmpty(target,bad)); } finally { unlinkSync(bad); }
  const blocked=docker(["exec","-i",target+"-db-1","psql","-XqAt","-U","postgres","-d","werewolf"],
    "SELECT NOT has_database_privilege('wolf_app','werewolf','connect') AND NOT has_database_privilege('wolf_schema','werewolf','connect') AND EXISTS(SELECT FROM spring_session)");
  assert.ok(blocked.trim()==="t");
  console.log("ok failed revocation leaves both roles disconnected");
  compose("down","--volumes");
  compose("up","-d","--wait","--wait-timeout","160","db");
  stage="restore";
  const check=restoreEmpty(target,file);
  assert.ok(check(fingerprint)===prior);
  assert.ok(check("SELECT (SELECT count(*) FROM spring_session)+(SELECT count(*) FROM login_grant)+(SELECT count(*) FROM guest_browser)+(SELECT count(*) FROM guest_account)+(SELECT count(*) FROM activity_owner WHERE guest_id IS NOT NULL)+(SELECT count(*) FROM guest_visit)+(SELECT count(*) FROM auth_attempt)")==="0");
  assert.ok(check("SELECT count(*) FROM pg_constraint WHERE NOT convalidated AND connamespace='public'::regnamespace")==="0");
  stage="relaunch";
  compose("up","-d","--no-build","--wait","--wait-timeout","240","app-a","gateway");
  const ca=docker(["exec",target+"-gateway-1","cat","/data/caddy/pki/authorities/local/root.crt"]);
  tls=new Agent({ca,keepAlive:true});
  const port=18443;
  bridge=spawn(process.execPath,["scripts/loopback.mjs",target,String(port)],{windowsHide:true,stdio:["ignore","pipe","pipe"]});
  await Promise.race([once(bridge.stdout,"data"),once(bridge,"exit").then(()=>{throw Error("bridge")})]);
  const client=new Client(tls,port);
  for(let i=0; i<10; i++){
    if((await client.call("/",undefined,0)).status===200)break;
    await sleep(2000);
  }
  stage="old authority";
  client.cookies=new Map(member.cookies);
  assert.ok(!(await client.state()).actor);
  client.cookies=new Map(guest.cookies);
  assert.ok(!(await client.state()).actor);
  stage="restored account";
  await client.visit();
  await client.call("/api/login",account);
  const actual=await client.state();
  assert.ok(actual.actor===profile.actor && actual.score===profile.score && actual.invitation===profile.invitation);
  assert.equal((await client.call("/api/diary")).value.length,1);
  assert.ok(!(await client.call("/api/clicks",{...click,actor:actual.actor})).value.applied);
  assert.ok(check(fingerprint)===prior);
  assert.ok((await client.call("/api/clicks",{requestId:randomUUID(),actor:actual.actor})).value.applied);
  assert.ok(sql(fingerprint)===prior);
  console.log("ok identical business data, new authority, replay, isolated write, unchanged source");
} catch(e) {
  console.error("Failed at",stage,e.name,e.status??"");
  // Surface error categories only, never row values or command lines.
  const safe=e.stderr?.toString().match(/(?:ERROR:|FATAL:) (?:role|schema|relation|constraint|extension|database|function|permission|must be|duplicate|unrecognized|column reference|syntax error|invalid input syntax)/gi);
  if(safe) console.error(safe.slice(0,3));
  process.exitCode=1;
} finally {
  agent.destroy(); tls?.destroy(); bridge?.kill();
  if(owned) compose("down","--volumes");
  if(tagged) docker(["image","rm",localImage]);
}
