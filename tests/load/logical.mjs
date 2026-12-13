// Controlled single-owner traffic. Keep the request ledger in memory and compare it with PostgreSQL.
import { Client, sql, agent } from "../local/client.mjs";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";

const sentences = {
  1:"이웃에게 먼저 인사했다.",
  2:"비를 맞던 사람에게 우산을 기울여 주었다.",
  5:"보름달이 뜬 저녁, 이웃집 식탁에 내 몫의 수저가 놓여 있었다.",
};
const appCount=Number(process.argv[2]);
const owner=new Client(), other=new Client();
const instances=new Map(), applied=new Map(), elapsed=[], denied=[];
let replays=0, first=0, retried=0;
async function send(data,expected=200,retry=false) {
  const start=performance.now();
  const {instance,status,value}=await owner.call("/api/clicks",data,0);
  elapsed.push(performance.now()-start);
  instances.set(instance,(instances.get(instance)||0)+1);
  assert.equal(status,expected);
  if (status!==200) {
    denied.push({id:data.requestId,status});
    return;
  }
  assert.ok(value.actor===data.actor);
  if(value.applied) {
    assert.ok(!applied.has(data.requestId));
    applied.set(data.requestId,value);
    if(retry) retried++; else first++;
  } else {
    const saved=applied.get(data.requestId);
    assert.ok(saved && saved.score===value.score && saved.revision===value.revision);
    replays++;
  }
}

try {
  const {actor}=await owner.visit();
  const second=await other.visit();
  const intent=()=>({actor,requestId:randomUUID()});
  const where=" WHERE guest_id='"+actor+"'";
  const normal=Array.from({length:24},intent);
  for(let i=0;i<normal.length;i+=6) await Promise.all(normal.slice(i,i+6).map(data=>send(data)));
  // Simulate a lost acknowledgement. The harness retains an independent server observation.
  await send(normal[0]);
  await send({...intent(),actor:second.actor},409);
  const unavailable=intent();
  sql("ALTER TABLE diary_entry ADD CONSTRAINT test_rollback CHECK(false) NOT VALID");
  try {
    await send(unavailable,503);
    await send(unavailable,503);
    assert.equal(sql("SELECT count(*) FROM activity_click WHERE request_id='"+unavailable.requestId+"'"),"0");
  } finally { sql("ALTER TABLE diary_entry DROP CONSTRAINT test_rollback"); }
  await send(unavailable,200,true);
  // Set only this synthetic owner's budget clock. The app itself must refuse and replenish it.
  const batch=Array.from({length:8},intent);
  sql("UPDATE activity_owner SET click_ready_at=clock_timestamp()+interval '12 seconds'"+where);
  const limited=performance.now();
  await Promise.all(batch.map(data=>send(data,429)));
  await send(normal[1]);
  assert.equal(sql("SELECT revision FROM activity_owner"+where),"25");
  assert.equal(sql("SELECT count(*) FROM activity_click WHERE request_id IN ("+denied.map(d=>"'"+d.id+"'").join(",")+") AND request_id<>'"+unavailable.requestId+"'"),"0");
  await sleep(Math.max(0,6500-(performance.now()-limited)));
  await send(batch[0],200,true);
  await send(batch[0]);
  const requests=[...new Set([...applied.keys(),...denied.map(d=>d.id)])];
  const rows=JSON.parse(sql(`SELECT json_agg(t) FROM (
    SELECT c.request_id,c.score,c.revision,c.reward,d.sentence,a.guest_id
    FROM activity_click c JOIN activity_owner a USING(owner_id) LEFT JOIN diary_entry d ON d.owner_id=c.owner_id AND d.revision=c.revision
    WHERE c.request_id IN (${requests.map(id=>"'"+id+"'").join(",")}) ORDER BY c.revision) t`));
  let score=0;
  for (const [i,row] of rows.entries()) {
    const expected=applied.get(row.request_id);
    score+=row.reward;
    assert.ok(expected && row.guest_id===actor && row.revision===i+1 && expected.revision===row.revision);
    assert.ok(row.score===score && expected.score===score && sentences[row.reward]===row.sentence);
    applied.delete(row.request_id);
  }
  const after=await owner.state();
  assert.ok(after.revision===rows.length && after.score===score && (await other.state()).revision===0);
  assert.ok(!applied.size && instances.size===appCount && !instances.has(undefined));
  assert.ok(first===24 && retried===2 && replays===3 && requests.length===34);
  elapsed.sort((a,b)=>a-b);
  console.log("controlled", JSON.stringify({
    http:elapsed.length,logical:requests.length,byApp:[...instances.values()],first,retried,replays,
    refused409:denied.filter(d=>d.status===409).length,limited429:denied.filter(d=>d.status===429).length,
    temporary503:denied.filter(d=>d.status===503).length,unresolved:applied.size,
    receipts:rows.length,score,medianMs:Math.round(elapsed[Math.floor(elapsed.length/2)]),
    p95Ms:Math.round(elapsed[Math.ceil(elapsed.length*0.95)-1]),
  }));
} catch(e) {
  console.error("control failed",e.name,e.stack?.match(/logical\.mjs:\d+/)?.[0],e.actual && Number.isInteger(e.actual)?e.actual:"");
  process.exitCode=1;
} finally {agent.destroy();}
