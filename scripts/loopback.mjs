// No Docker port publishing. Each local TCP connection is passed unchanged to Caddy.
import { createServer } from "node:net";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";

const cwd = fileURLToPath(new URL("../", import.meta.url));
const project = process.argv[2] ?? "werewolf";
const port = Number(process.argv[3] ?? 8443);
if (!/^werewolf(?:-[a-z0-9]+)?$/.test(project)) throw new Error("Unexpected project");
const name = project + "-gateway-1";
const peers = new Set();
const listener = createServer((socket) => {
  const child = spawn("docker", ["exec", "-i", name, "nc", "127.0.0.1", "8443"],
    { cwd, windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });
  peers.add(child);
  const close = () => { socket.destroy(); child.kill(); peers.delete(child); };
  child.on("exit", close).on("error", close);
  child.stdin.on("error", close);
  child.stdout.on("error", close);
  socket.on("error", close).on("close", close);
  socket.pipe(child.stdin);
  child.stdout.pipe(socket);
});
listener.listen(port, "127.0.0.1");
await once(listener, "listening");
console.log("Werewolf https://127.0.0.1:" + port);
for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => {
  listener.close();
  for (const peer of peers) peer.kill();
});
