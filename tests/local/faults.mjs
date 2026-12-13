// Only controlled, disposable loopback pairs. Run without a concurrent browser or load job.
import { project, sql, Client, agent, ca, port } from "./client.mjs";
import { docker } from "../../scripts/backup.mjs";
import { randomBytes, randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { connect } from "node:http2";
import assert from "node:assert/strict";

const node = service => project+"-"+service+"-1";
const change = (action,service) => docker([action,node(service)]);
const group = process.argv[2] || "normal";
const stamp = () => Date.now();
const client = new Client(), guest = new Client();
const restarts=()=>docker(["inspect","--format","{{.RestartCount}}",node("app-a"),node("app-b")]).trim().split(/\s+/).map(Number);
const route=async(c=client,path="/api/state")=>{
  try { return await c.call(path,undefined,0); }
  catch {return {status:0};}
};
async function recover(start, label) {
  const seen = new Set();
  let bad=0, first=null;
  do {
    const r=await route();
    if(r.status===200 && r.value.nickname) {
      first??=stamp()-start;
      seen.add(r.instance);
    } else bad++;
    if(seen.size===2) break;
    await sleep(500);
  } while(stamp()-start<160000);
  console.log(label,{first,both:stamp()-start,bad,nodes:seen.size});
  assert.equal(seen.size,2);
}
async function exclude(action) {
  let start=stamp();
  let errors=0, healthy=0, last=0, excluded=null;
  const calls=[];
  change(action,"app-a");
  try {
    for(let i=0; i<32; i++){
      calls.push(route(guest).then(r=>{
        if(r.status===200 && r.instance==="b")healthy++;
        else {errors++;last=i;}
      }));
      await sleep(1000);
    }
    await Promise.all(calls);
    excluded=last+1;
    console.log(action,"last failure window s",excluded,"success",healthy,"failed",errors,
      "health",docker(["inspect","--format","{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}",node("app-a")]).trim());
    assert.ok(last<28 && healthy>=5);
  } finally {
    start=stamp();
    change(action==="pause"?"unpause":"start","app-a");
  }
  await recover(start,action+" recovery ms");
}
async function database() {
  const start=stamp();
  let fail=0,proxy=0,first=null;
  change("stop","db");
  try {
    while(stamp()-start<30000){
      const r=await route();
      if(r.status!==200)fail++;
      const asset=await route(guest,"/art/OFL.txt");
      if(asset.status===503){proxy++;first??=stamp()-start;}
      await sleep(1000);
    }
    console.log(group,"DB outage ms",stamp()-start,"state failures",fail,"static unavailable",proxy,"first excluded ms",first,"restarts",restarts());
    assert.ok(fail>0);
    assert.ok(group==="db" ? proxy>0 : proxy===0);
  } finally {
    const up=stamp();
    change("start","db");
    await recover(up,group+" DB restart ms");
  }
}
async function pool() {
  const lock=spawn("docker",["exec","-i",node("db"),"psql","-XqAt","-v","ON_ERROR_STOP=1","-U","postgres","-d","werewolf"],{windowsHide:true});
  const h=connect("https://127.0.0.1:"+port,{ca,servername:"localhost"});
  const sample=()=>new Promise((resolve,reject)=>{
    const request=h.request({":path":"/api/state",cookie:[...guest.cookies].map(([k,v])=>k+"="+v).join("; ")});
    request.on("response",headers=>resolve(headers[":status"]));
    request.on("error",reject);
    request.resume();request.end();
  });
  try {
    assert.equal(await sample(),200);
    lock.stdin.write("BEGIN; LOCK activity_owner IN ACCESS EXCLUSIVE MODE; SELECT 1;\n");
    await Promise.race([once(lock.stdout,"data"),sleep(12000).then(()=>{throw Error("lock")})]);
    const all=Array.from({length:16},sample);
    await sleep(3300);
    const waiting=sql("SELECT count(*) FROM pg_stat_activity WHERE datname='werewolf' AND wait_event_type='Lock'");
    console.log("blocked connections",waiting);
    lock.stdin.end("ROLLBACK;\n");
    const statuses=await Promise.all(all);
    console.log("pool outcomes",Object.fromEntries([200,503,500,502].map(s=>[s,statuses.filter(x=>x===s).length])));
    assert.ok(Number(waiting)>0 && statuses.includes(503));
  } finally { if(!lock.stdin.writableEnded)lock.stdin.end("ROLLBACK;\n");h.close(); }
  await recover(stamp(),"pool release ms");
}
try {
  for(const name of ["db","app-a","app-b","gateway"]){
    assert.ok(docker(["inspect","--format",'{{index .Config.Labels "com.docker.compose.project"}}',node(name)]).trim()===project);
  }
  const previous=restarts();
  await client.visit();
  await client.call("/api/register",{requestId:randomUUID(),nickname:"안전"+randomUUID().slice(0,8),password:randomBytes(20).toString("hex")});
  const before=await client.state(), current=await guest.visit();
  await guest.call("/api/clicks",{actor:current.actor,requestId:randomUUID()});
  const check=async()=>{
    const after=await guest.state();
    assert.ok((await client.state()).actor===before.actor && after.actor===current.actor && after.revision===1);
  };
  await recover(stamp(),"baseline ms");
  if(group==="normal"||group==="app") {
    await exclude("stop");
    await check();
    await exclude("pause");
    await check();
    await pool();
  }
  if(group!=="app") await database();
  await check();
  assert.deepEqual(previous,restarts());
  console.log("ok preserved session, guest and score. restarts",previous);
} catch(e) { console.error(e.name,e.stack?.split("\n").filter(l=>l.includes("faults.mjs:")).map(l=>l.match(/mjs:\d+/)?.[0]));process.exitCode=1; }
finally {agent.destroy();}
