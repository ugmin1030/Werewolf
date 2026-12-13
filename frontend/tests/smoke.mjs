import { chromium, firefox, webkit } from "playwright";
import assert from "node:assert/strict";
import { randomUUID, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const project = process.env.WOLF_TEST_PROJECT;
const engine = process.argv[2] || "chrome";
const base = "https://127.0.0.1:" + (process.env.WOLF_TEST_PORT || 8443);
if (!/^werewolf-test[a-z0-9]*$/.test(project || "") || !/^https:\/\/127\.0\.0\.1:\d+$/.test(base)) {
  throw Error("An isolated werewolf-test project on loopback is mandatory");
}
const output = path.join(root, ".local", project, "visual");
fs.mkdirSync(output, { recursive: true });
const database = (sql) => execFileSync("docker", ["exec", "-i", project + "-db-1", "psql", "-XqAt",
  "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", "werewolf"], { input: sql, encoding: "utf8",
    stdio: ["pipe","pipe","pipe"] }).trim();

const type = { chrome: chromium, msedge: chromium, firefox, webkit }[engine];
const options = type === chromium ? { channel: engine } : {};
const browser = await type.launch({ ...options, headless: true });
const errors = [];
const assets = new Set();
const contexts = [];
const safety = { ignoreHTTPSErrors: true, viewport: {width: 900, height: 1130}, locale: "ko-KR" };
function monitor(p) {
  p.setDefaultTimeout(35000);
  p.on("pageerror", e => errors.push(e.name));
  p.on("response", r => {
    const u = new URL(r.url());
    if (u.pathname.startsWith("/art/") && r.ok()) assets.add(u.pathname);
    if (u.origin !== base && u.protocol === "https:") errors.push("external");
    if (r.status() >= 500) errors.push("server " + r.status());
  });
  p.on("requestfailed", r => {
    const path=new URL(r.url()).pathname;
    if (path.startsWith("/api/") || path.startsWith("/art/")) errors.push("network "+path);
  });
  p.on("console", e => {
    if(e.type()!=="error" || /status of (400|401|403|409)|Failed to load resource.*(400|401|403|409)/.test(e.text()))return;
    const tag=e.text().match(/Failed to load resource|Content Security Policy|TypeError|timed out|cancelled|access control checks|SSL error|Load failed|WebSocket/i)?.[0];
    const category=e.text().match(/(?:script|style|font|connect|object|img|base|frame|default|worker)-src|inline (?:style|script)|stylesheet|inline event handler|eval/i)?.[0];
    errors.push([tag??"console",category??"",e.location().lineNumber]);
  });
}
async function fresh(width = 900) {
  const c = await browser.newContext({ ...safety, viewport: {width,height:width<500?844:1130} });
  contexts.push(c);
  c.on("page",monitor);
  return c.newPage();
}
async function open(p, suffix = "/") {
  await p.bringToFront();
  await p.goto(base + suffix, { waitUntil: "domcontentloaded", timeout: 60000 });
  await p.locator(".wolf:enabled").waitFor();
  await p.evaluate(() => document.fonts.ready);
}
const actor = p => p.evaluate(async () => (await (await fetch("/api/state")).json()).actor);
const waitScore = async p => p.waitForFunction(() => Number(document.querySelector("output")?.textContent)>0);
const nick = () => "달" + randomUUID().slice(0,8);
const password = randomBytes(20).toString("hex") + " 한글!";
// Capture on Chromium and Firefox. Playwright's WebKit screenshot inserts a stylesheet,
// which itself violates the production CSP. Check that engine without injected styles.
const snap = async (p,name) => {
  if (type!==webkit || process.env.WOLF_CAPTURE_WEBKIT==="1") {
    await p.screenshot({caret:"initial",path:path.join(output, engine+"-"+name+".png")});
  }
};
async function submit(p,name,pass) {
  await p.getByLabel("닉네임").fill(name);
  await p.getByLabel("비밀번호").fill(pass);
  await p.getByLabel("비밀번호").press("Enter");
}
const register = async (p, name) => {
  await p.getByRole("button",{name:"로그인"}).click();
  await p.getByText("회원가입",{exact:true}).click();
  await submit(p, name, password);
  await p.getByRole("button",{name,exact:true}).waitFor();
};
async function run() {
  console.log("Browser",engine,browser.version());
  const p = await fresh();
  await open(p);
  await snap(p,"home");
  const first = await actor(p);
  assert.ok(first);
  const cookie = (await p.context().cookies()).find(c=>c.name==="__Host-werewolf-guest");
  assert.ok(cookie && cookie.httpOnly && cookie.secure && cookie.sameSite==="Lax" && cookie.path==="/" && !cookie.domain.startsWith("."));
  assert.ok(Math.abs(cookie.expires - Date.now()/1000 - 604800) < 100);
  await p.reload();
  await p.locator(".wolf:enabled").waitFor();
  assert.ok(first === await actor(p));
  const font = await p.evaluate(async () => {
    await document.fonts.ready;
    return Array.from(document.fonts).some(f=> f.family.includes("Kkokkoma") && f.status==="loaded") &&
      getComputedStyle(document.querySelector("output")).fontFamily.includes("Kkokkoma");
  });
  assert.ok(font);
  await p.locator(".wolf").press("Enter");
  await waitScore(p);
  const before = await p.locator("output").textContent();
  await p.getByRole("button",{name:"일기장"}).click();
  await snap(p,"login");
  await p.getByText("회원가입",{exact:true}).click();
  await submit(p, "a ", "x");
  await p.getByText(/닉네임은 한글/).waitFor();
  await snap(p,"invalid");
  const name = nick();
  await submit(p,name,password);
  await p.getByRole("button",{name,exact:true}).waitFor();
  assert.equal(await p.locator("output").textContent(),before);
  await p.getByRole("button",{name:"일기장"}).click();
  await p.locator("li").first().waitFor();
  assert.equal(await p.locator("li").count(),1);
  await snap(p,"diary");
  await p.getByRole("button",{name:"메인으로"}).click();
  await p.locator(".wolf").click();
  await p.waitForFunction(n=>Number(document.querySelector("output")?.textContent)>n,Number(before));
  await p.getByRole("button",{name:"게시판"}).click();
  await p.locator("td").getByText(name,{exact:true}).or(p.getByRole("cell",{name,exact:true})).first().waitFor();
  await snap(p,"board");
  await p.getByRole("button",{name:"메인으로"}).click();
  console.log("ok cookie, font, click, forms, signup, ownership, board, diary");
  const link = await p.evaluate(async () => (await (await fetch("/api/state")).json()).invitation);
  assert.ok(link);
  if (type===chromium) {
    await p.context().grantPermissions(["clipboard-read","clipboard-write"], {origin:base});
    await p.locator(".identity").click();
    await p.getByText("초대 링크가 복사되었습니다.").waitFor();
    assert.ok(await p.evaluate(async code=>new URL(await navigator.clipboard.readText()).searchParams.get("invite")===code,link));
    await p.context().clearPermissions();
    await p.evaluate(()=>Object.defineProperty(navigator.clipboard,"writeText",{value:async()=>{throw new Error("denied")}}));
    await p.locator(".identity").click();
    await p.getByText("초대 링크를 복사하지 못했습니다.").waitFor();
  }
  const q = await fresh(390);
  await open(q,"/?invite="+link);
  await snap(q,"mobile");
  const guest = await actor(q);
  assert.ok(guest && guest!==first);
  const invitee = nick();
  await register(q,invitee);
  assert.equal(database("SELECT count(*) FROM infection i JOIN member_account c USING(member_id) JOIN member_account p ON p.member_id=i.parent_id WHERE p.nickname='"+name+"' AND c.nickname='"+invitee+"'"),"1");
  await contexts.pop().close();
  const originalScore = await p.locator("output").textContent();
  await contexts.pop().close();
  const r = await fresh(390);
  await open(r);
  await r.locator(".wolf").click();
  await waitScore(r);
  await r.locator(".identity").click();
  await submit(r,name,"incorrect");
  await r.getByText("닉네임 혹은 비밀번호를 확인해주세요.").waitFor();
  await submit(r,name,password);
  await r.locator(".wolf:enabled").waitFor();
  assert.equal(await r.locator("output").textContent(),originalScore);
  console.log("ok invitation, member login, guest isolation");
  for (const file of ["wolf.png","board.png","ring.png","diary.png","kkokkoma.woff2"]) assert.ok(assets.has("/art/"+file));
  assert.equal(errors.length,0);
}
try { await run(); }
catch(e) { console.error("Browser check:",e.name, e.stack?.split("\n").filter(l=>l.includes("smoke.mjs:")).map(l=>l.match(/mjs:\d+/)?.[0]), errors);process.exitCode=1; }
finally { await browser.close(); }
