import { chromium } from "playwright";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { runtimeDir } from "../../scripts/runtime.mjs";
import { sep } from "node:path";
import { Client, sql, project, agent, port } from "../../tests/local/client.mjs";

const base = "https://127.0.0.1:" + port;
const folder = runtimeDir(project,"visual") + sep;
mkdirSync(folder,{recursive:true});
const engine = process.argv[2] || "chrome";
const profile = folder + "profile-" + randomUUID();
const options = {
  channel:engine, headless:true, locale:"ko-KR", ignoreHTTPSErrors:true,
  viewport:{width:1280,height:820}, ignoreDefaultArgs:["--disable-back-forward-cache"],
};
let context;
const errors = [];
const snaps = (p,name) => p.screenshot({path:folder+engine+"-"+name+".png"});
const open = async (p, suffix="/") => {
  await p.goto(base+suffix,{waitUntil:"domcontentloaded"});
  await p.locator(".wolf:enabled").waitFor();
};
const state = p => p.evaluate(async () => (await (await fetch("/api/state")).json()));
const count = () => Number(sql("SELECT count(*) FROM guest_account WHERE ended_at IS NULL AND expires_at>now()"));
async function start() {
  context = await chromium.launchPersistentContext(profile, options);
  context.setDefaultTimeout(45000);
  await context.addInitScript(() => {
    window.addEventListener("pageshow", event=>{window.wasCached=event.persisted;});
  });
  context.on("page",page=>page.on("pageerror",e=>errors.push(e.name)));
  return context.newPage();
}
const mk = async () => {
  const client = new Client();
  await client.visit();
  const nickname = "별" + randomUUID().slice(0,8);
  await client.call("/api/register",{requestId:randomUUID(),nickname,password:randomBytes(25).toString("hex")});
  return (await client.state()).invitation;
};

async function run() {
  const a=await mk(), b=await mk();
  const p=await start(), q=await context.newPage();
  const n=count();
  // Browser networking without document activation must not create an account.
  assert.equal((await context.request.get(base+"/?invite="+a,{headers:{"Sec-Purpose":"prefetch"}})).status(),200);
  assert.equal(n,count());
  await Promise.all([open(p),open(q)]);
  const first = (await state(p)).actor;
  assert.ok(first && first === (await state(q)).actor && count()===n+1);
  await p.locator(".wolf").click();
  await q.waitForFunction(()=>Number(document.querySelector("output")?.textContent)>0);
  const direct = await state(q);
  await open(p,"/?other=1");
  assert.ok((await state(p)).actor===first);
  await open(q,"/?invite="+a);
  const second = (await state(p)).actor;
  assert.ok(second && second !== first);
  await p.waitForFunction(()=>document.querySelector("output")?.textContent.includes("클릭"));
  await p.reload();
  await p.locator(".wolf:enabled").waitFor();
  assert.ok((await state(p)).actor===second);
  await open(p,"/?invite="+b);
  const third = (await state(p)).actor;
  assert.ok(third && third!==second);
  const debug=await context.newCDPSession(p);
  await debug.send("Page.enable");
  debug.on("Page.backForwardCacheNotUsed",e=>console.log("cache exclusion",e.notRestoredExplanations.map(x=>x.reason)));
  await p.goBack();
  await p.waitForFunction(()=>window.wasCached!==undefined);
  await p.locator(".wolf:enabled").waitFor();
  assert.ok((await state(p)).actor===third);
  console.log("ok simultaneous tabs, preview, broadcast, route changes, reload, back. BFCache hit",await p.evaluate(()=>window.wasCached===true));
  await q.close();
  await open(p);
  const directAgain = (await state(p)).actor;
  assert.ok(directAgain && directAgain!==direct.actor);
  await context.close();
  const r = await start();
  await open(r);
  assert.ok((await state(r)).actor===directAgain);
  const cookie = (await context.cookies()).find(c=>c.name==="__Host-werewolf-guest");
  await context.addCookies([{...cookie,value:randomBytes(32).toString("base64url")}]);
  await open(r);
  const replaced=(await state(r)).actor;
  assert.ok(replaced && replaced!==directAgain);
  await context.clearCookies();
  await open(r);
  assert.ok((await state(r)).actor!==replaced);
  console.log("ok profile restart, tampered and deleted cookies");

  const cdp = await context.newCDPSession(r);
  await cdp.send("DOM.enable");
  await cdp.send("CSS.enable");
  await r.evaluate(async () => {
    for (const [id, text] of [
      ["letters","가힣 늑대인간 ABCxyz 0123456789 !@#$%^&* 0/O 1/I/l"],
      ["fallback","🐺"],["longname","달빛열두글자닉네임테스트"],
      ["one","이웃에게 먼저 인사했다."],
      ["two","비를 맞던 사람에게 우산을 기울여 주었다."],
      ["five","보름달이 뜬 저녁, 이웃집 식탁에 내 몫의 수저가 놓여 있었다."],
    ]) {
      const sample = document.createElement("p");
      sample.id=id; sample.textContent=text;
      document.body.prepend(sample);
    }
    await document.fonts.ready;
  });
  const {root} = await cdp.send("DOM.getDocument");
  for (const id of ["letters","fallback","longname","one","two","five"]) {
    const { nodeId }=await cdp.send("DOM.querySelector",{nodeId:root.nodeId,selector:"#"+id});
    const { fonts }=await cdp.send("CSS.getPlatformFontsForNode",{nodeId});
    console.log(id,fonts.map(f=>[f.familyName,f.glyphCount,f.isCustomFont]));
    assert.ok(fonts.some(f=>f.glyphCount>0 && f.isCustomFont===(id!=="fallback")));
  }
  await snaps(r,"letters");
  await open(r);
  const background = context.waitForEvent("page");
  await cdp.send("Target.createTarget",{url:"about:blank",background:true});
  const hidden=await background;
  const bg=await context.newCDPSession(hidden);
  await bg.send("Emulation.setFocusEmulationEnabled",{enabled:false});
  await r.bringToFront();
  const priorTab=(await state(r)).actor;
  await hidden.goto(base+"/?invite="+a,{waitUntil:"load"});
  const visibility=await hidden.evaluate(()=>document.visibilityState);
  if (visibility==="hidden") assert.ok((await state(r)).actor===priorTab && (await hidden.locator(".wolf:enabled").count())===0);
  await hidden.bringToFront();
  await hidden.locator(".wolf:enabled").waitFor();
  assert.ok(priorTab!==(await state(hidden)).actor);
  console.log("background initial state",visibility);
  await hidden.close();
  await r.bringToFront();
  await open(r);
  let prior;
  let tries=0;
  await r.route("**/api/clicks",async route=>{
    const value=route.request().postDataJSON();
    tries++;
    if (tries===1) {
      prior=value.requestId;
      await route.fetch();
      await route.abort("failed");
    } else {
      assert.ok(value.requestId===prior);
      await route.continue();
    }
  });
  await r.locator(".wolf").click();
  await r.waitForFunction(()=>Number(document.querySelector("output")?.textContent)>0);
  assert.ok(tries===2 && (await state(r)).revision===1);
  await r.unroute("**/api/clicks");
  console.log("ok lost click response and same ID retry");
  await r.getByRole("button",{name:"게시판"}).click();
  await r.getByText("회원가입",{exact:true}).click();
  const nickname="달빛0O1Il"+randomUUID().slice(0,5);
  const password=randomBytes(17).toString("hex");
  const submit=async(name,pass)=>{
    await r.getByLabel("닉네임").fill(name);
    await r.getByLabel("비밀번호").fill(pass);
    await r.getByRole("button",{name:"확인"}).click();
  };
  const taken=sql("SELECT nickname FROM member_account ORDER BY nickname LIMIT 1");
  await submit(taken,"");
  await r.getByText(/이미 사용 중인/).waitFor();
  await submit(nickname,"");
  await r.getByText(/비밀번호는 15/).waitFor();
  await submit(nickname,password+"\t");
  await r.getByText(/제어 문자를 제거/).waitFor();
  let signup, attempts=0;
  await r.route("**/api/register",async route=>{
    const request=route.request().postDataJSON();
    if(++attempts===1){
      signup=request.requestId;
      await route.fetch();
      await route.abort("failed");
    } else {
      assert.ok(signup===request.requestId);
      await route.continue();
    }
  });
  await submit(nickname,password);
  await r.locator(".wolf:enabled").waitFor();
  assert.equal(attempts,2);
  await r.unroute("**/api/register");
  const member=await state(r);
  assert.ok(member.nickname===nickname);
  const memberCookie=(await context.cookies()).find(c=>c.name==="__Host-werewolf-member");
  assert.ok(memberCookie && memberCookie.httpOnly && memberCookie.secure && memberCookie.sameSite==="Lax" && memberCookie.path==="/" && !memberCookie.domain.startsWith("."));
  await r.setViewportSize({width:375,height:780});
  await snaps(r,"name");
  for(let i=0; i<8; i++)await r.locator(".wolf").click();
  await r.waitForFunction(async()=> (await(await fetch("/api/state")).json()).revision===9);
  await r.getByRole("button",{name:"일기장"}).click();
  await r.locator("li").last().waitFor();
  const diary=sql("SELECT sentence FROM diary_entry JOIN activity_owner USING(owner_id) JOIN member_account USING(member_id) WHERE nickname='"+nickname+"' ORDER BY diary_entry.revision DESC");
  assert.ok((await r.locator("li").allTextContents()).join("\n")===diary);
  await snaps(r,"diary-small");
  await r.getByRole("button",{name:"메인으로"}).click();
  await r.getByRole("button",{name:"게시판"}).click();
  await r.locator("tbody tr").first().waitFor();
  const rows=await r.locator("tbody tr").evaluateAll(list=>list.map(row=>[Number(row.cells[0].textContent),Number(row.cells[2].textContent)]));
  let ties=0;
  rows.forEach(([rank,score],i)=>{
    const tied=i && rows[i-1][1]===score;
    if(tied)ties++;
    assert.equal(rank,tied?rows[i-1][0]:i+1);
  });
  assert.ok(ties>0);
  await snaps(r,"board-small");
  const box=r.locator(".ranking");
  await box.evaluate(node=>{node.scrollTop=node.scrollHeight;});
  assert.ok(await box.evaluate(node=>node.scrollTop>0 && node.querySelector("tr").getBoundingClientRect().top<node.getBoundingClientRect().top));
  await snaps(r,"board-bottom");
  sql("UPDATE login_grant SET active_at=now()-interval '30 minutes' WHERE member_id=(SELECT member_id FROM member_account WHERE nickname='"+nickname+"')");
  await r.reload();
  await r.getByLabel("닉네임").waitFor();
  await r.waitForFunction(()=>location.hash==="#login");
  assert.ok(!(await state(r)).nickname);
  console.log("ok validation priority, member cookie, tied rankings, protected page expiry");
  await open(r,"/?invite=invalid");
  const invalid=await state(r);
  assert.equal(sql("SELECT count(*) FROM guest_account WHERE guest_id='"+invalid.actor+"' AND route='DIRECT'"),"1");
  await open(r,"/?invite="+a);
  await r.locator(".wolf").click();
  await r.waitForFunction(()=>Number(document.querySelector("output").textContent)>0);
  const past=await state(r);
  await r.locator(".identity").click();
  await r.getByText("회원가입",{exact:true}).click();
  await r.getByLabel("닉네임").fill("만료"+randomUUID().slice(0,8));
  await r.getByLabel("비밀번호").fill(randomBytes(20).toString("hex"));
  sql("UPDATE guest_account SET last_used_at=now()-interval '169 hours',expires_at=now()-interval '1 hour' WHERE guest_id='"+past.actor+"'");
  let posts=0;
  r.on("request",req=>{ if(req.url().endsWith("/api/visits")) posts++; });
  for(let i=0;i<2;i++) {
    const poll=r.waitForResponse(res=>res.url().endsWith("/api/state"));
    await r.evaluate(()=>dispatchEvent(new Event("online")));
    const snapshot=await (await poll).json();
    assert.ok(!snapshot.actor && snapshot.next===past.next);
  }
  assert.equal(posts,0);
  await r.locator(".confirm").click();
  await r.locator(".wolf:enabled").waitFor();
  const replacement=await state(r);
  assert.ok(replacement.nickname && replacement.revision===0 && replacement.score===0);
  assert.equal(sql("SELECT count(*) FROM registration r JOIN infection i USING(member_id) JOIN member_account m ON m.member_id=i.parent_id "+
    "WHERE r.member_id='"+replacement.actor+"' AND r.old_guest<>'"+past.actor+"' AND m.invitation='"+a+"'"),"1");
  console.log("ok invalid invite DIRECT, expired guest unchanged on sync, fresh invited signup without old activity");
  assert.equal(errors.length,0);
}
try { await run(); }
catch(e) { console.error(e.name,e.stack?.split("\n").filter(l=>l.includes("state.mjs:")).map(l=>l.match(/mjs:\d+/)?.[0]),errors);process.exitCode=1; }
finally { await context?.close(); agent.destroy(); }
