import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { request, Agent } from "node:https";
import { fileURLToPath } from "node:url";

export const project = process.env.WOLF_TEST_PROJECT ?? "";
if (!/^werewolf-test[a-z0-9]*$/.test(project)) throw Error("Use an isolated werewolf-test project");
export const port = Number(process.env.WOLF_TEST_PORT ?? "8443");
export const ca = readFileSync(fileURLToPath(new URL("../../.local/" + project + "/root.crt", import.meta.url)));
export const agent = new Agent({ ca, keepAlive: true, maxSockets: 6, maxFreeSockets: 6 });
export function sql(statement) {
  return execFileSync("docker", ["exec", "-i", project + "-db-1", "psql","-XqAt","-U","postgres","-d","werewolf","-v","ON_ERROR_STOP=1"],
    { input: statement, encoding:"utf8", stdio:["pipe","pipe","pipe"] }).trim();
}
export class Client {
  constructor(tls = agent, targetPort = port) { this.tls = tls; this.port = targetPort; }
  cookies = new Map();
  nodes = new Set();
  async call(path, body, expected = 200, csrf = true) {
    const post = body !== undefined;
    const data = post ? JSON.stringify(body) : "";
    const headers = {
      "Cookie": Array.from(this.cookies, ([k,v])=>k+"="+v).join("; "),
      "Content-Type": "application/json", "Content-Length": Buffer.byteLength(data),
    };
    if (post && csrf) headers["X-XSRF-TOKEN"] = this.cookies.get("__Host-XSRF-TOKEN") || "";
    return new Promise((resolve, reject) => {
      const req = request({ host:"127.0.0.1", port:this.port, method:post?"POST":"GET", path, agent:this.tls, headers, timeout:25000 }, res => {
        const instance = res.headers["x-werewolf-instance"];
        if (instance) this.nodes.add(instance);
        for (const cookie of res.headers["set-cookie"] || []) {
          const first = cookie.split(";")[0], where = first.indexOf("=");
          this.cookies.set(first.slice(0,where), first.slice(where+1));
        }
        let raw="";
        res.setEncoding("utf8");
        res.on("data", c=>raw+=c);
        res.on("end",()=>{
          if (expected && expected!==res.statusCode) {
            reject(Error(path.split("?")[0]+" expected "+expected+" got "+res.statusCode));
            return;
          }
          const json = raw && res.headers["content-type"]?.includes("json");
          try { resolve({status:res.statusCode, instance, issued: (res.headers["set-cookie"] || []).some(v=>v.startsWith("__Host-werewolf-guest=")), value: json?JSON.parse(raw):raw}); }
          catch {reject(Error("Invalid response body"))}
        });
      });
      req.on("error",e=>reject(Error(e.code || "transport")));
      req.on("timeout",()=>req.destroy(Error("timeout")));
      req.end(data);
    });
  }
  async state() { return (await this.call("/api/state")).value; }
  async visit(invitation=null) {
    let state = await this.state();
    if (!state.next && !state.nickname) state = (await this.call("/api/browser",{})).value;
    return (await this.call("/api/visits", {order:state.next, requestId:randomUUID(), invitation})).value;
  }
}
