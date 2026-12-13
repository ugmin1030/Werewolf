// Run with a quiet, disposable pair. Only the worker below injects a session-storage failure.
import { Client, sql, agent } from "./client.mjs";
import { randomUUID, randomBytes } from "node:crypto";
import assert from "node:assert/strict";

const nickname = () => "별A" + randomUUID().slice(0, 8);
const account = () => ({
  nickname: nickname(), requestId: randomUUID(),
  password: " " + randomBytes(14).toString("hex") + " 🐺한 글! ",
});
const copy = source => {
  const result = new Client();
  result.cookies = new Map(source.cookies);
  return result;
};
const guestKey = "__Host-werewolf-guest", memberKey = "__Host-werewolf-member";
const csrfKey = "__Host-XSRF-TOKEN";

async function run() {
  const c = new Client();
  for (const path of ["/actuator/health", "/actuator/prometheus", "/v3/api-docs", "/_test/session-marker"]) {
    await c.call(path, undefined, 404);
  }
  await c.call("/");
  assert.ok(!c.cookies.get(guestKey));
  await c.state();
  await c.call("/api/browser", {}, 403, false);
  const invalid = randomBytes(32).toString("base64url");
  c.cookies.set(guestKey, invalid);
  assert.ok(!(await c.state()).next);
  await c.call("/api/browser", {});
  assert.ok(c.cookies.get(guestKey) !== invalid);
  const visit = { order: 1, requestId: randomUUID() };
  await c.call("/api/visits", {...visit, order: 100000}, 409);
  const { value: first, issued } = await c.call("/api/visits", visit);
  assert.ok(issued && first.actor && first.next === 2);
  assert.ok(!(await c.call("/api/visits", visit)).issued);
  for (const path of ["/api/diary", "/api/board"]) await c.call(path,undefined,401);
  console.log("ok internal routes, CSRF, server-issued identity, prefetch, ordering, retry without renewal");

  const click = { actor: first.actor, requestId: randomUUID() };
  const pair = await Promise.all([c.call("/api/clicks", click),c.call("/api/clicks", click)]);
  assert.equal(new Set(pair.map(r => r.instance)).size, 2);
  assert.equal(pair.filter(r => r.value.applied).length,1);
  assert.ok(pair.every(r => r.value.score === pair[0].value.score));
  const score = pair[0].value.score;
  const acc = account();
  const original = copy(c);
  const results = await Promise.all([c.call("/api/register",acc),c.call("/api/register",acc)]);
  assert.equal(new Set(results.map(r => r.instance)).size,2);
  assert.ok(c.cookies.get(memberKey) && c.cookies.get(csrfKey) !== original.cookies.get(csrfKey));
  const member = await c.state();
  assert.ok(member.nickname === acc.nickname && member.score === score);
  assert.ok((await c.state()).actor === member.actor);
  assert.ok((await c.call("/api/diary")).value.length === 1);
  assert.ok(!(await c.call("/api/clicks",{...click,actor:member.actor})).value.applied);
  await original.call("/api/clicks",click,409);
  await original.call("/api/register",{...acc,nickname:nickname()},401);
  await original.call("/api/register",acc);
  assert.ok((await original.state()).actor === member.actor);
  assert.equal(sql("SELECT count(*) FROM registration r JOIN member_account m USING(member_id) JOIN infection USING(member_id) WHERE nickname='"+acc.nickname+"'"),"1");
  console.log("ok paired clicks and signup, reauthentication, lost response, preserved history");

  const other = new Client();
  const g = await other.visit(member.invitation);
  await other.call("/api/register",acc,409);
  await other.call("/api/login",{...acc,password:acc.password.trim()},401);
  assert.ok((await other.state()).actor === g.actor);
  const secondary = account();
  await other.call("/api/register", secondary);
  assert.equal((await other.call("/api/diary?member="+member.actor)).value.length,0);
  assert.ok((await other.state()).invitation !== member.invitation);
  await other.call("/api/clicks",click,409);
  const who = "member_id=(SELECT member_id FROM member_account WHERE nickname='"+secondary.nickname+"')";
  const last = () => sql("SELECT extract(epoch FROM active_at) FROM login_grant WHERE "+who);
  const prior = last();
  await other.state();
  await other.call("/api/board");
  assert.ok(prior === last());
  const interaction = {order:0,requestId:randomUUID()};
  await other.call("/api/visits",interaction);
  const after = last();
  await other.call("/api/visits",interaction);
  assert.ok(prior !== after && after === last());
  const old = other.cookies.get(memberKey);
  sql("UPDATE login_grant SET active_at=clock_timestamp()-interval '30 minutes' WHERE "+who);
  await other.call("/api/diary",undefined,401);
  await other.visit();
  await other.call("/api/login",{...secondary,nickname:secondary.nickname.toLowerCase()});
  assert.ok(other.cookies.get(memberKey) && old !== other.cookies.get(memberKey));
  sql("UPDATE login_grant SET started_at=clock_timestamp()-interval '8 hours' WHERE "+who);
  await other.call("/api/board",undefined,401);
  console.log("ok account isolation, activity versus polling, idle and absolute expiry, session replacement");

  const pending = new Client(), existing = new Client(), retry = account();
  const g1=await pending.visit(member.invitation);
  const originalClick={actor:g1.actor,requestId:randomUUID()};
  const approved=(await pending.call("/api/clicks",originalClick)).value;
  const before = await existing.visit();
  const pendingSnapshot = copy(pending);
  sql("ALTER TABLE spring_session_attributes ADD CONSTRAINT test_block CHECK(false) NOT VALID");
  try {
    for (const [client, path, body] of [[pending,"register",retry],[existing,"login",acc]]) {
      const res = await client.call("/api/"+path,body,0);
      console.log("injected",path,res.status,typeof res.value==="object"?res.value.code:"no-code");
      assert.ok(res.status>=500);
    }
  } finally { sql("ALTER TABLE spring_session_attributes DROP CONSTRAINT test_block"); }
  assert.ok((await existing.state()).actor === before.actor);
  assert.equal(sql("SELECT count(*) FROM member_account WHERE nickname='"+retry.nickname+"'"),"1");
  assert.ok(!(await pendingSnapshot.state()).actor);
  const g2=await pendingSnapshot.visit();
  await pendingSnapshot.call("/api/clicks",{actor:g2.actor,requestId:randomUUID()});
  await pendingSnapshot.call("/api/register",{...retry,invitation:member.invitation},409);
  await pendingSnapshot.call("/api/register",{...retry,password:retry.password.trim()},401);
  await pendingSnapshot.call("/api/register",{...acc,requestId:retry.requestId},409);
  await other.call("/api/register",retry,409);
  sql("ALTER TABLE spring_session_attributes ADD CONSTRAINT test_retry CHECK(false) NOT VALID");
  try { await pendingSnapshot.call("/api/register",retry,503); }
  finally { sql("ALTER TABLE spring_session_attributes DROP CONSTRAINT test_retry"); }
  assert.ok((await pendingSnapshot.state()).actor===g2.actor);
  const restored=copy(pendingSnapshot);
  await pendingSnapshot.call("/api/register",retry);
  // A second snapshot didn't receive the first success response.
  await restored.call("/api/register",retry);
  const authenticated=await restored.state();
  assert.ok(authenticated.nickname===retry.nickname && authenticated.score===approved.score && authenticated.revision===1);
  assert.ok(!(await restored.call("/api/clicks",{...originalClick,actor:authenticated.actor})).value.applied);
  assert.ok((await restored.call("/api/diary")).value.length===1);
  assert.equal(sql("SELECT count(*) FROM registration r JOIN infection i USING(member_id) JOIN activity_owner a USING(member_id) WHERE r.member_id='"+authenticated.actor+"' AND r.old_guest='"+g1.actor+"' AND i.parent_id='"+member.actor+"' AND a.revision=1"),"1");
  assert.equal(sql("SELECT count(*) FROM guest_account WHERE guest_id='"+g2.actor+"' AND ended_at IS NULL"),"0");
  sql("UPDATE login_grant SET active_at=now()-interval '31 min' WHERE member_id='"+authenticated.actor+"'");
  await restored.call("/api/state",undefined,401);
  const g3=await restored.visit();
  assert.ok(g3.actor && g3.actor!==g2.actor && g3.actor!==g1.actor && g3.revision===0);
  console.log("ok failed recovery retains G2, retried G1 once, changed credentials/browser refused, fresh G3");
  await existing.call("/api/login",acc);
  assert.ok((await existing.state()).actor === member.actor);
  console.log("ok injected JDBC session failure, guest rollback on login, signup recovery");

  const limiter = new Client();
  const limited=await limiter.visit();
  const key="(SELECT 'browser:'||browser_id FROM guest_account WHERE guest_id='"+limited.actor+"')";
  sql("INSERT INTO auth_attempt VALUES ("+key+",date_trunc('minute',clock_timestamp()),12)");
  const isolated=await Promise.all([limiter.call("/api/login",acc,429),limiter.call("/api/login",acc,429)]);
  assert.equal(new Set(isolated.map(r=>r.instance)).size,2);
  const clean=new Client();
  await clean.visit();
  await clean.call("/api/login",acc);
  assert.ok((await clean.state()).actor===member.actor);
  console.log("ok one browser limited on both replicas, independent login succeeds");
  sql("DELETE FROM auth_attempt WHERE bucket="+key);
  sql("UPDATE auth_attempt SET attempts=60,period=date_trunc('minute',clock_timestamp()) WHERE bucket='auth'");
  try {
    const attempts = await Promise.all([limiter.call("/api/login",acc,429),limiter.call("/api/login",acc,429)]);
    assert.equal(new Set(attempts.map(r=>r.instance)).size,2);
  } finally { sql("DELETE FROM auth_attempt WHERE bucket='auth'"); }
  console.log("ok database-backed authentication limit on both replicas");
}

try { await run(); } catch (e) {
  console.error(e.name, e.stack?.split("\n").filter(s=>s.includes("regression.mjs:")).map(s=>s.match(/mjs:\d+/)?.[0]),
    e.message.includes("expected") && e.message.startsWith("/api/") ? e.message.split("?")[0] : "check failed");
  process.exitCode=1;
} finally { agent.destroy(); }
