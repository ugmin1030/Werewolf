import http from "k6/http";
import { Counter, Trend, Rate } from "k6/metrics";
import { sleep } from "k6";

const project = __ENV.WOLF_TEST_PROJECT || "";
if (!/^werewolf-test[a-z0-9]+$/.test(project) || __ENV.WOLF_TEST_PORT!=="8443") throw Error("Disposable loopback only");
const origin="https://127.0.0.1:8443";
const errors=new Rate("business_errors");
const success=new Counter("accepted");
const servedA=new Counter("served_a");
const servedB=new Counter("served_b");
const limited=new Counter("limited");
const timedOut=new Counter("timed_out");
const replay=new Counter("idempotent");
const elapsed=new Trend("business_ms",true);
const authentication=new Trend("auth_ms",true);
const mode=__ENV.MODE || "mix";
export const options={
  vus:Number(__ENV.USERS||2), duration:__ENV.SPAN||"20s",
  noCookiesReset:true, insecureSkipTLSVerify:true, maxRedirects:0, gracefulStop:"20s",
  summaryTrendStats:["med","p(95)","p(99)","max"],
};
const id=()=>crypto.randomUUID();
function send(path,data,tag){
  const jar=http.cookieJar().cookiesForURL(origin+"/");
  const params={timeout:"15s",headers:{"Content-Type":"application/json",
    "X-XSRF-TOKEN":(jar["__Host-XSRF-TOKEN"]||[""])[0]},tags:{name:path}};
  const res=http.request(data?"POST":"GET",origin+"/api/"+path,data?JSON.stringify(data):null,params);
  let result;
  try { result=res.body?res.json():{}; } catch { result=null; }
  const ok=res.status===200 && !!result && (tag!=="retry" || result.applied===false);
  errors.add(!ok);
  success.add(ok?1:0);
  elapsed.add(res.timings.duration);
  if(path==="login"||path==="register") authentication.add(res.timings.duration);
  limited.add(res.status===429?1:0);
  timedOut.add(res.error_code===1050?1:0);
  replay.add(ok && tag==="retry"?1:0);
  servedA.add(res.headers["X-Werewolf-Instance"]==="a"?1:0);
  servedB.add(res.headers["X-Werewolf-Instance"]==="b"?1:0);
  return ok?result:null;
}
function guest(){
  const current=send("state");
  if(!current)return null;
  const prepared=current.next?current:send("browser",{});
  if(!prepared)return null;
  return send("visits",{requestId:id(),order:prepared.next});
}
export function setup(){
  if(mode!=="hot")return {};
  const shared=guest();
  if(!shared?.actor)throw Error("No guest");
  return { actor:shared.actor,jar:http.cookieJar().cookiesForURL(origin+"/") };
}
let initialized=false;
export default function(data){
  if(mode==="hot"){
    if(!initialized){
      for(const name in data.jar)http.cookieJar().set(origin+"/",name,data.jar[name][0],{secure:true,path:"/"});
      initialized=true;
    }
    send("clicks",{actor:data.actor,requestId:id()});
  } else {
    if(!initialized){
      const first=guest();
      if(!first?.actor){sleep(1);return;}
      const click={actor:first.actor,requestId:id()};
      send("clicks",click);
      send("clicks",click,"retry");
      const account={nickname:"별"+id().slice(0,8),password:id(),requestId:id()};
      if(!send("register",account)){sleep(1);return;}
      http.cookieJar().clear(origin+"/");
      if(!guest()||!send("login",account)){sleep(1);return;}
      initialized=true;
    }
    const session=send("state");
    if(session?.nickname){
      const click={actor:session.actor,requestId:id()};
      send("clicks",click);
      send("clicks",click,"retry");
      send("board");
      send("diary");
    }
  }
  sleep(0.15);
}
export function handleSummary(data) {
  const result={};
  for(const name of ["accepted","business_ms","auth_ms","business_errors","served_a","served_b","timed_out","limited","idempotent","http_reqs"])
    result[name]=data.metrics[name]?.values ?? {};
  return { stdout: "MEASURE "+JSON.stringify(result)+"\n" };
}
