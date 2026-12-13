// Synthetic rows only. Requires the test pair to use a 10 s scheduler.
import { sql, project, agent, Client } from "./client.mjs";
import { docker } from "../../scripts/backup.mjs";
import { setTimeout as sleep } from "node:timers/promises";
import { randomUUID, randomBytes } from "node:crypto";
import assert from "node:assert/strict";
const names=["app-a","app-b"].map(app=>project+"-"+app+"-1");
const stamp=()=>Date.now();
async function until(check,limit=60000){
  const end=stamp()+limit;
  while(stamp()<end){
    const result=check();
    if(result)return result;
    await sleep(1000);
  }
  throw Error("timeout");
}
const locks="SELECT count(*) FROM pg_locks WHERE locktype='advisory' AND objid=807301 AND granted";
const rows="SELECT count(*) FROM guest_account WHERE ended_at < now()-interval '24 days'";
const business="SELECT count(*) FROM registration JOIN activity_owner USING(member_id) JOIN infection USING(member_id)";
const remove="DROP TRIGGER IF EXISTS pause_sweep ON guest_account; DROP FUNCTION IF EXISTS pause_sweep(); DROP SEQUENCE IF EXISTS sweep_attempt;";
const metrics = name => docker(["exec",name,"wget","-qO-","http://127.0.0.1:8080/actuator/prometheus"])
  .split("\n").filter(l=>/^werewolf_cleanup_(duration_seconds_count|removed_total|failures_total|pending|oldest_seconds) /.test(l));
let stopped;
try {
  const addresses=names.map(n=>docker(["inspect","--format","{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}",n]).trim());
  const c=new Client();
  const g=await c.visit();
  const click={actor:g.actor,requestId:randomUUID()};
  await c.call("/api/clicks",click);
  await c.call("/api/register",{nickname:"보존"+randomUUID().slice(0,8),password:randomBytes(22).toString("hex"),requestId:randomUUID()});
  const before=await c.state();
  const recovery=new Client(), pending=await recovery.visit(before.invitation);
  const data={nickname:"지연"+randomUUID().slice(0,8),password:randomBytes(18).toString("hex"),requestId:randomUUID()};
  const id="(SELECT browser_id FROM guest_account WHERE guest_id='"+pending.actor+"')";
  const recent=()=>sql("SELECT last_activity_at FROM guest_browser WHERE browser_id="+id);
  sql("UPDATE guest_browser SET issued_at=now()-interval '10 days',last_activity_at=now()-interval '10 days' WHERE browser_id="+id+
      ";UPDATE guest_visit SET confirmed_at=now()-interval '10 days' WHERE browser_id="+id);
  const prior=recent();
  const attempt={actor:pending.actor,requestId:randomUUID()};
  const approved=(await recovery.call("/api/clicks",attempt)).value;
  const used=recent();
  await recovery.call("/api/clicks",attempt);
  assert.ok(used!==prior && used===recent());
  sql("ALTER TABLE spring_session_attributes ADD CONSTRAINT test_pause CHECK(false) NOT VALID");
  try { await recovery.call("/api/register",data,503); }
  finally { sql("ALTER TABLE spring_session_attributes DROP CONSTRAINT test_pause"); }
  const n=sql(business);
  assert.equal(sql(rows),"0");
  sql(`BEGIN;
    WITH b AS (INSERT INTO guest_browser(identifier_hash)
       SELECT sha256(gen_random_uuid()::text::bytea) FROM generate_series(1,250) RETURNING browser_id)
    INSERT INTO guest_account(browser_id,route,last_used_at,expires_at,ended_at)
      SELECT browser_id,'DIRECT',now()-interval '40 days',now()-interval '33 days',now()-interval '30 days' FROM b;
    CREATE SEQUENCE sweep_attempt;
    GRANT USAGE ON SEQUENCE sweep_attempt TO wolf_app;
    CREATE FUNCTION pause_sweep() RETURNS trigger LANGUAGE plpgsql AS $$
       BEGIN IF nextval('sweep_attempt')=1 THEN PERFORM pg_sleep(40); END IF; RETURN NULL; END; $$;
    CREATE TRIGGER pause_sweep BEFORE DELETE ON guest_account FOR EACH STATEMENT EXECUTE FUNCTION pause_sweep();
    DELETE FROM cleanup_run;
    COMMIT;`);
  const owner=await until(()=>sql("SELECT host(a.client_addr) FROM pg_locks l JOIN pg_stat_activity a USING(pid) WHERE l.locktype='advisory' AND objid=807301 AND granted"));
  stopped=names[addresses.indexOf(owner)];
  assert.ok(stopped && sql(locks)==="1");
  await sleep(11500);
  assert.equal(sql(locks),"1");
  // Terminate only the JVM holding the project's lock. Its PostgreSQL backend can remain asleep until it notices EOF.
  const start=stamp();
  docker(["stop","-t","1",stopped]);
  await until(()=>sql(locks)==="0" || sql(rows)==="0",115000);
  console.log("lock holder loss to unlock ms",stamp()-start);
  sql(remove);
  await until(()=>sql(rows)==="0",90000);
  console.log("backlog recovered ms",stamp()-start);
  assert.equal(sql(business),n);
  assert.equal(sql("SELECT count(*) FROM cleanup_run WHERE slot=date_trunc('hour',now())"),"1");
  const other=names.find(name=>name!==stopped);
  console.log("surviving scheduler",metrics(other));
  assert.equal((await c.call("/api/diary")).value.length,1);
  assert.ok(!(await c.call("/api/clicks",{...click,actor:before.actor})).value.applied);
  assert.equal(sql("SELECT count(*) FROM guest_account WHERE guest_id='"+pending.actor+"'"),"0");
  assert.equal(sql("SELECT count(*) FROM guest_browser b JOIN registration r ON b.identifier_hash=r.browser_hash WHERE r.request_id='"+data.requestId+"'"),"1");
  await recovery.call("/api/register",data);
  const recovered=await recovery.state();
  assert.ok(recovered.nickname===data.nickname && recovered.score===approved.score && recovered.revision===1);
  assert.ok(!(await recovery.call("/api/clicks",{...attempt,actor:recovered.actor})).value.applied);
  console.log("ok cleanup, slot, ownership, duplicate prevention, recent click and interrupted registration");
} catch (e) {
  console.error(e.name,e.stack?.split("\n").filter(l=>l.includes("cleanup.mjs:")).map(l=>l.match(/mjs:\d+/)?.[0]));process.exitCode=1;
} finally {
  agent.destroy();
  try { sql(remove); } finally { if(stopped)docker(["start",stopped]); }
}
