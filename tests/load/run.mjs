// Bounded synthetic workload. Preflight verifies this project's CA and replica before k6 starts.
import { Client, project, agent, sql } from "../local/client.mjs";
import { docker } from "../../scripts/backup.mjs";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";
import assert from "node:assert/strict";

const [mode="mix",users="2",duration="20",fault="off"]=process.argv.slice(2);
const peer=project+"-app-a-1";
const run=async()=>{
  if (!["mix","hot"].includes(mode) || !["1","2","3","4","5","6"].includes(users) ||
      !/^([5-9]|[1-9][0-9]|1[0-2][0-9])$/.test(duration) || process.env.WOLF_TEST_PORT!=="8443") throw Error("Limits");
  const client=new Client();
  const ready=await client.call("/api/state");
  assert.ok(["a","b"].includes(ready.instance));
  agent.destroy();
  const count=()=>sql("SELECT count(*), coalesce(sum(reward),0) FROM activity_click");
  const initial=count();
  const test=spawn(process.env.K6_PATH||"k6",["run","--quiet","--no-usage-report","--address","127.0.0.1:0","tests/load/traffic.js"],
    {env:{...process.env,USERS:users,SPAN:duration+"s",MODE:mode},windowsHide:true,stdio:["ignore","pipe","pipe"]});
  let log="",fail="";
  const finished=once(test,"close");
  test.stdout.on("data",b=>log+=b);
  test.stderr.on("data",b=>fail+=b);
  const start=Date.now();
  let maximum=0,locks=0, samples=0,down=false,stopped=false;
  const stats={};
  try {
    while(test.exitCode===null){
      await sleep(1800);
      if(fault==="fault" && !stopped && (Date.now()-start)>8000){
        docker(["stop",peer]); down=true;stopped=true;
        console.log("stopped ms",Date.now()-start);
      }
      if(down && (Date.now()-start)>32000){
        docker(["start",peer]);down=false;
        console.log("started ms",Date.now()-start);
      }
      const [active,waiting]=sql("SELECT count(*),count(*) FILTER(WHERE wait_event_type='Lock') FROM pg_stat_activity WHERE datname='werewolf'").split("|");
      maximum=Math.max(maximum,+active);
      locks=Math.max(locks,+waiting);
      ++samples;
      const ids=docker(["ps","--filter","label=com.docker.compose.project="+project,"-q"]).trim();
      assert.ok(ids);
      const rows=docker(["stats","--no-stream","--format","{{.Name}} {{.CPUPerc}} {{.MemUsage}}",...ids.split(/\s+/)]);
      for(const row of rows.split("\n")){
        const [name,cpu,mem]=row.split(" ");
        if(!name || !name.startsWith(project+"-"))continue;
        const key=name.slice(project.length+1,-2);
        const old=stats[key]||[0,0];
        stats[key]=[Math.max(old[0],parseFloat(cpu)),Math.max(old[1],parseFloat(mem)*(mem.endsWith("GiB")?1024:mem.endsWith("KiB")?1/1024:1))];
      }
    }
    const [status]=await finished;
    const summary=log.split("\n").find(line=>line.startsWith("MEASURE "));
    if(status!==0 || !summary){
      console.error("runner",status,fail.match(/(?:ReferenceError|TypeError|SyntaxError|GoError|unknown flag|not defined|not a function|invalid config)[^\\\n]{0,70}/g)?.slice(0,2));
      throw Error("k6");
    }
    const m=JSON.parse(summary.slice(8));
    console.log("result",mode,users,duration,JSON.stringify(m));
    const invalid=sql(`SELECT count(*) FROM activity_owner a WHERE
      score<>(SELECT coalesce(sum(reward),0) FROM activity_click c WHERE c.owner_id=a.owner_id)
      OR revision<>(SELECT count(*) FROM activity_click c WHERE c.owner_id=a.owner_id)
      OR least(revision,100)<>(SELECT count(*) FROM diary_entry d WHERE d.owner_id=a.owner_id)`);
    console.log("DB",initial,"to",count(),"inconsistent",invalid,"connections",maximum,"locks",locks,"samples",samples,JSON.stringify(stats));
    assert.ok(invalid==="0" && m.accepted.count>0);
    if(fault!=="fault")assert.ok(m.business_errors.rate===0 && (mode==="hot" || m.idempotent.count>0));
  } finally {
    if(down)docker(["start",peer]);
    if(test.exitCode===null)test.kill();
  }
};
try { await run(); }
catch(e){ console.error(e.name,e.stack?.split("\n").filter(l=>l.includes("run.mjs:")).map(l=>l.match(/mjs:\d+/)?.[0]));process.exitCode=1; }
finally {agent.destroy();}
