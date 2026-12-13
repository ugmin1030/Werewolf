// Playwright enables focus emulation on attached pages. Use a new browser's private
// DevTools pipe for this check so visibility is entirely controlled by Chrome.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { connect } from "node:tls";
import { createHash } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import assert from "node:assert/strict";
import { ca, port, sql, project } from "../../tests/local/client.mjs";

const host = "127.0.0.1";
const server = connect({host,port,ca});
await once(server,"secureConnect");
const key = server.getPeerX509Certificate().publicKey.export({type:"spki",format:"der"});
const pin = createHash("sha256").update(key).digest("base64");
server.destroy();
const profile = mkdtempSync(fileURLToPath(new URL("../../.local/"+project+"/tab-",import.meta.url)));
const chrome = spawn(process.env.CHROME_PATH || join(process.env.ProgramFiles,"Google/Chrome/Application/chrome.exe"),[
  "--headless","--no-first-run","--disable-background-networking","--disable-sync",
  "--no-default-browser-check","--enable-automation","--disable-extensions",
  "--disable-background-timer-throttling","--disable-renderer-backgrounding",
  "--user-data-dir="+profile,"--ignore-certificate-errors-spki-list="+pin,"--remote-debugging-pipe","about:blank",
],{windowsHide:true,stdio:["ignore","ignore","ignore","pipe","pipe"]});
let serial = 0, buffer = "";
const pending = new Map();
chrome.stdio[4].setEncoding("utf8").on("data",part=>{
  const messages = (buffer+part).split("\0");
  buffer = messages.pop();
  for (const raw of messages) {
    const message = JSON.parse(raw);
    pending.get(message.id)?.(message);
  }
});
async function call(method,params={},sessionId) {
  const id = ++serial;
  const result = new Promise((resolve,reject)=>{
    const timeout = setTimeout(()=>reject(Error("timeout "+method+" #"+id)),45000);
    pending.set(id,msg=>{
      clearTimeout(timeout);
      pending.delete(id);
      if (msg.error) reject(Error(method)); else resolve(msg.result);
    });
  });
  chrome.stdio[3].write(JSON.stringify({id,method,params,sessionId})+"\0");
  return result;
}
const count = () => Number(sql("SELECT count(*) FROM guest_account WHERE ended_at IS NULL"));
try {
  await call("Target.createTarget",{url:"about:blank"});
  const before = count();
  const {targetId} = await call("Target.createTarget",{url:"about:blank",background:true});
  const {sessionId} = await call("Target.attachToTarget",{targetId,flatten:true});
  await call("Runtime.runIfWaitingForDebugger",{},sessionId);
  const read = async expression => (await call("Runtime.evaluate",{expression,awaitPromise:true},sessionId)).result.value;
  const wait = async condition => {
    for(let i=0;i<100;i++){
      if(await read(condition)) return;
      await sleep(400);
    }
    throw Error("page timeout");
  };
  console.log("before navigation",await read("document.visibilityState"));
  const navigation = await call("Page.navigate",{url:"https://"+host+":"+port+"/"},sessionId);
  assert.ok(!navigation.errorText);
  await sleep(1000);
  console.log("after navigation",await read("document.visibilityState"));
  await wait("document.readyState==='complete' && !!document.querySelector('#root > *')");
  await sleep(1500);
  assert.equal(await read("document.visibilityState"),"hidden");
  assert.equal(await read("performance.getEntriesByType('resource').filter(e=>new URL(e.name).pathname.startsWith('/api/')).length"),0);
  assert.equal(count(),before);
  await call("Target.activateTarget",{targetId});
  await wait("document.visibilityState==='visible' && !!document.querySelector('.wolf:enabled')");
  assert.equal(await read("fetch('/api/state').then(r=>r.json()).then(s=>!!s.actor)"),true);
  assert.equal(count(),before+1);
  console.log("ok hidden without API or guest, visible with one active guest");
} finally {
  const closed = once(chrome,"close");
  const watchdog = setTimeout(()=>chrome.kill(),8000);
  void call("Browser.close").catch(()=>chrome.kill());
  await closed;
  clearTimeout(watchdog);
  for (const finish of pending.values()) finish({error:true});
}
