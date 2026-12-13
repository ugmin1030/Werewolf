// Disposable pair only. Print stages and counts, never Playwright request dumps or SQL values.
import { chromium } from "playwright";
import { randomBytes, randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { Client, agent, port, project, sql } from "../../tests/local/client.mjs";
import { docker } from "../../scripts/backup.mjs";

const base = "https://127.0.0.1:" + port + "/";
const channel = process.argv[2] || "chrome";
const fresh = () => ({nickname:"복구"+randomUUID().slice(0,8),password:randomBytes(19).toString("hex"),requestId:randomUUID()});
const state = p => p.evaluate(async () => (await fetch("/api/state")).json());
const fail = route => route.fulfill({status:503,body:"{}"});
const refresh = p => p.evaluate(() => window.dispatchEvent(new Event("online")));
const one = query => assert.equal(sql("SELECT count(*) "+query),"1");
const ready = p => p.locator(".wolf:enabled").waitFor();
const url = inviter => base+"?invite="+inviter.invitation;
const open = async (p,inviter) => { await p.goto(url(inviter)); await ready(p); };
const click = async p => {
  await p.locator(".wolf").click();
  await p.waitForFunction(()=>Number(document.querySelector("output")?.textContent)>0);
};
const login = async (p,account) => {
  await p.getByLabel("닉네임").fill(account.nickname);
  await p.getByLabel("비밀번호").fill(account.password);
};
const submit = p => p.locator(".confirm").click();
const signup = async (p,account) => {
  await p.locator(".identity").click();
  await p.getByText("회원가입",{exact:true}).click();
  await login(p,account);
};
const alert = p => p.getByText("일시적으로 요청을 처리할 수 없습니다. 잠시 후 다시 시도해 주세요.",{exact:true}).waitFor();
const expired = name => sql("UPDATE login_grant SET active_at=now()-interval '31 minutes' WHERE member_id=(SELECT member_id FROM member_account WHERE nickname='"+name+"')");
async function inviter() {
  const c=new Client();
  await c.visit();
  await c.call("/api/register",fresh());
  return c.state();
}

let browser, stage="launch";
const errors=[];
async function tab() {
  const context=await browser.newContext({ignoreHTTPSErrors:true,locale:"ko-KR"});
  context.setDefaultTimeout(45000);
  context.on("page",p=>p.on("pageerror",e=>errors.push(e.name)));
  return context.newPage();
}

async function expiry(p,account,diary) {
  if(diary) {
    await p.getByRole("button",{name:"일기장"}).click();
    await p.locator("li").first().waitFor();
  }
  expired(account.nickname);
  const statuses=[];
  await p.route("**/api/state",async route=>{
    if(statuses.length) {statuses.push(503);return fail(route);}
    const res=await route.fetch();
    statuses.push(res.status());
    return route.fulfill({response:res});
  });
  if(diary) {
    await p.evaluate(()=>{
      window.dispatchEvent(new Event("online"));
      document.dispatchEvent(new Event("visibilitychange"));
    });
  } else await refresh(p);
  if(diary) await p.waitForFunction(()=>location.hash==="#login");
  else await p.waitForFunction(()=>document.querySelector(".identity")?.textContent==="로그인");
  await p.waitForFunction(()=>document.querySelector("[role=alert]")?.textContent.length>0);
  assert.equal(await p.locator("li, .diary, .board").count(),0);
  assert.ok(!(await p.locator("body").innerText()).includes(account.nickname));
  if (!statuses.includes(503)) await p.waitForResponse(r=>r.url().endsWith("/api/state") && r.status()===503);
  assert.ok(statuses[0]===401 && statuses.includes(503));
  await p.unroute("**/api/state");
  if(!diary) {
    await ready(p);
    const next=await state(p);
    assert.ok(next.actor && !next.nickname && next.revision===0);
  }
  console.log("ok explicit 401, subsequent 503, cleared",diary?"diary":"home and new guest");
}

async function interruptedVisit(a,b) {
  stage="A to B offline";
  const p=await tab(), account=fresh();
  await open(p,a);
  await click(p);
  const first=await state(p);
  let blocked=true, submitted=0;
  const visits=[];
  await p.route("**/api/visits",route=>{
    visits.push(route.request().postDataJSON());
    return blocked ? fail(route) : route.continue();
  });
  p.on("request",r=>{if(r.url().endsWith("/api/register"))submitted++;});
  await p.goto(url(b));
  await p.locator(".offline").waitFor();
  assert.ok(await p.locator(".wolf").isDisabled());
  await signup(p,account);
  assert.ok(await p.locator(".confirm").isDisabled());
  await p.getByLabel("비밀번호").press("Enter");
  one("FROM guest_account WHERE ended_at IS NULL AND guest_id='"+first.actor+"' AND inviter_id='"+a.actor+"'");
  assert.equal(submitted,0);
  blocked=false; // no visibility or online event
  await p.locator(".confirm:enabled").waitFor();
  assert.ok(visits.length>=3 && visits.every(v=>v.order===first.next && v.requestId===visits[0].requestId));
  await submit(p);
  await ready(p);
  const member=await state(p);
  assert.ok(member.nickname===account.nickname && member.revision===0 && member.score===0);
  one("FROM infection WHERE member_id='"+member.actor+"' AND parent_id='"+b.actor+"'");
  console.log("ok failed B, gated signup, same order and ID, automatic recovery, parent B, no A transfer");
  stage="protected expiry";
  await click(p);
  await expiry(p,account,true);
  await p.context().close();

  stage="login response loss";
  const l=await tab();
  await open(l,a);
  await l.locator(".identity").click();
  await login(l,account);
  let committed=false;
  await l.route("**/api/login",async route=>{
    const response=await route.fetch();
    committed ||= response.ok();
    return route.fulfill({response,status:503,body:"{}"});
  });
  await submit(l);
  await ready(l);
  assert.ok(committed && (await state(l)).actor===member.actor);
  console.log("ok login success body lost, session reconciled");
  stage="home expiry";
  await expiry(l,account,false);
  await l.context().close();
}

async function tabs(a,b) {
  const p=await tab(),q=await p.context().newPage();
  stage="superseded visit";
  await open(p,a);
  await p.route("**/api/visits",fail);
  await p.goto(url(b));
  await p.locator(".offline").waitFor();
  await open(q,a);
  const latest=await state(q);
  await p.unroute("**/api/visits");
  await refresh(p);
  await ready(p);
  const old=await state(p);
  assert.ok(latest.actor===old.actor && latest.next===old.next);
  stage="two lost sends, then another actor";
  const attempts=[];
  await p.route("**/api/clicks",r=>{attempts.push(r.request().postDataJSON().requestId);return r.abort();});
  await p.locator(".wolf").click();
  await p.waitForFunction(()=>!!localStorage.getItem("werewolf.pending"));
  await signup(p,fresh());
  await submit(p);
  await alert(p);
  assert.ok(attempts.length===4 && new Set(attempts).size===1 && (await state(p)).revision===0);
  await open(q,b);
  const second=await state(q);
  assert.ok(second.actor!==latest.actor);
  await click(q);
  assert.equal((await state(q)).revision,1);
  assert.ok(!await q.evaluate(()=>localStorage.getItem("werewolf.pending")));
  console.log("ok newer tab wins, both sends absent, unresolved signup blocked, new account first click");
  await p.close();
  stage="lost click response and receipt";
  const lost=[];
  await q.route("**/api/clicks",async r=>{
    const response=await r.fetch();
    lost.push([r.request().postDataJSON().requestId,(await response.json()).applied]);
    return r.abort();
  });
  await q.locator(".wolf").click();
  await q.waitForFunction(()=>!!localStorage.getItem("werewolf.pending"));
  const account=fresh();
  await signup(q,account);
  await submit(q);
  await alert(q);
  assert.ok(lost.length===4 && lost[0][1] && lost.filter(v=>v[1]).length===1 && lost.every(v=>v[0]===lost[0][0]));
  await q.unroute("**/api/clicks");
  await submit(q);
  await ready(q);
  assert.equal((await state(q)).revision,2);
  one("FROM activity_click WHERE request_id='"+lost[0][0]+"'");
  assert.ok((await q.evaluate(async()=> (await (await fetch("/api/diary")).json()).length))===2);
  console.log("ok committed click, four responses lost, single receipt and transfer");
  await q.context().close();
}

async function signupRecovery(a,b) {
  stage="signup and JDBC failure";
  const p=await tab(),account=fresh();
  await open(p,a);
  await click(p);
  const g1=await state(p);
  await signup(p,account);
  const sends=[];
  let drop=false, blocked=false;
  await p.route("**/api/register",async r=>{
    const res=await r.fetch();
    sends.push({id:r.request().postDataJSON().requestId,status:res.status()});
    if(drop) {blocked=true;return r.abort();}
    return r.fulfill({response:res});
  });
  await p.route("**/api/state",r=>blocked?fail(r):r.continue());
  sql("ALTER TABLE spring_session_attributes ADD CONSTRAINT test_signup CHECK(false) NOT VALID");
  try { await submit(p); await alert(p); }
  finally { sql("ALTER TABLE spring_session_attributes DROP CONSTRAINT test_signup"); }
  assert.ok(sends.length===2 && sends.every(s=>s.status===503));
  const id=sends[0].id;
  assert.ok(await p.evaluate(k=>sessionStorage.getItem("werewolf.signup")===k,id));
  one("FROM registration WHERE old_guest='"+g1.actor+"'");
  const q=await p.context().newPage();
  await open(q,b);
  await click(q);
  const g2=await state(q);
  assert.ok(g2.actor && g1.actor!==g2.actor && g2.revision===1);
  stage="rate limited retry";
  const key="(SELECT 'browser:'||browser_id FROM guest_account WHERE guest_id='"+g2.actor+"')";
  // Preserve the original id even if a minute boundary falls between the two requests.
  sql("UPDATE auth_attempt SET attempts=12,period=date_trunc('minute',clock_timestamp()) WHERE bucket="+key);
  try { await submit(p); await alert(p); assert.equal(sends.at(-1).status,429); }
  finally { sql("DELETE FROM auth_attempt WHERE bucket="+key); }
  assert.ok((await state(q)).actor===g2.actor);
  await q.close();
  stage="signup success lost, state down";
  drop=true;
  await submit(p);
  await alert(p);
  assert.ok(sends.some(s=>s.status===200) && await p.evaluate(k=>sessionStorage.getItem("werewolf.signup")===k,id));
  drop=false;
  blocked=false;
  await submit(p);
  await ready(p);
  const after=await state(p);
  assert.ok(sends.every(s=>s.id===id));
  assert.ok(after.nickname===account.nickname && after.revision===1 && after.score===g1.score);
  one("FROM registration r JOIN infection i USING(member_id) JOIN member_account m USING(member_id) "+
    "JOIN activity_owner o USING(member_id) JOIN activity_click c USING(owner_id) "+
    "WHERE m.nickname='"+account.nickname+"' AND r.old_guest='"+g1.actor+"' AND i.parent_id='"+a.actor+"' AND o.revision=1");
  assert.equal(sql("SELECT count(*) FROM guest_account WHERE guest_id='"+g2.actor+"' AND ended_at IS NULL"),"0");
  console.log("ok G1 committed, JDBC failed twice, G2 used, 429, replies and state lost, one G1 transfer, G2 closed");
  await p.context().close();
}

async function outage(a) {
  stage="real DB offline";
  const p=await tab();
  await open(p,a);
  await click(p);
  const before=await state(p);
  const displayed=await p.locator("output").textContent();
  const start=Date.now();
  docker(["stop",project+"-db-1"]);
  try {
    await refresh(p);
    await p.locator(".offline").waitFor({timeout:75000});
    assert.ok(displayed===await p.locator("output").textContent());
  } finally { docker(["start",project+"-db-1"]); }
  const up=Date.now();
  await p.locator(".offline").waitFor({state:"detached",timeout:105000});
  const after=await state(p);
  assert.ok(before.actor===after.actor && before.score===after.score && before.next===after.next);
  console.log("ok PostgreSQL stop through observed failure ms",up-start,"automatic state recovery ms",Date.now()-up);
  await p.context().close();
}

try {
  browser=await chromium.launch({channel,headless:true});
  const a=await inviter(),b=await inviter();
  await interruptedVisit(a,b);
  await tabs(a,b);
  await signupRecovery(a,b);
  if(channel==="chrome") await outage(a);
  assert.equal(errors.length,0);
  console.log("ok",channel,"page errors",errors.length);
} catch(e) {
  console.error("failed",stage,e.name,e.stack?.match(/recovery\.mjs:\d+/)?.[0]);
  process.exitCode=1;
} finally {
  agent.destroy();
  await browser?.close();
}
