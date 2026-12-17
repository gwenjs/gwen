/**
 * Stand-in registry run as `node -e <source> <ping> <counterDir> <put plan>`.
 * It reads its port from the config.json that withRegistry wrote in its working directory, and counts its own
 * launches and PUTs in `counterDir` (a directory of the test, so the counts survive the teardown of the temp dir).
 * ping: "serve" answers; "hang-first" does not listen on the first launch; "hang-always" never listens;
 * "exit" exits at once; "refuse" closes its listener and answers one ping with `connection: close`;
 * "refuse-hold" is "refuse" followed by a 300 ms block of the event loop, to make a late close certain.
 * put plan: a comma list of ok | reset | stall | hold | 401 | 503; the last entry repeats.
 * hold counts the PUT, then blocks the event loop for 1.5 s without an answer: the PUTs sent meanwhile wait unread.
 * Where a server listens, SIGTERM drains before exiting: the stand-in sends one request to its own port and exits (code 0)
 * from that request's handler, or at once when no listener is left. The accept backlog is FIFO, so every PUT written
 * before the signal is read, and counted, first. Counters: conn-N is an accepted connection, bytes-N one that had read
 * bytes at exit (the drain request itself is not counted).
 * stall answers only after 2.5 s: a client without a per-try limit gets a late token, it does not wait forever.
 */
export const STAND_IN = `
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const [, ping, counterDir, plan] = process.argv;
function next(prefix) {
  const count = fs.readdirSync(counterDir).filter((name) => name.startsWith(prefix + "-")).length + 1;
  fs.writeFileSync(path.join(counterDir, prefix + "-" + count), String(process.pid));
  return count;
}
const launch = next("launch");
if (ping === "exit") process.exit(3);
if (ping === "hang-always" || (ping === "hang-first" && launch === 1)) {
  setInterval(() => {}, 1000);
} else {
  const steps = plan.split(",");
  const port = Number(JSON.parse(fs.readFileSync("config.json", "utf8")).listen.split(":")[1]);
  /** @type {Map<import("node:net").Socket, number>} */
  const sockets = new Map();
  const server = http.createServer((req, res) => {
    if (req.url === "/-/drain") {
      const own = sockets.get(req.socket);
      sockets.delete(req.socket);
      fs.rmSync(path.join(counterDir, "conn-" + own));
      for (const [socket, id] of sockets) {
        if (socket.bytesRead > 0) fs.writeFileSync(path.join(counterDir, "bytes-" + id), "");
      }
      res.end("{}", () => process.exit(0));
      return;
    }
    if (req.url === "/-/ping") {
      if (ping === "refuse" || ping === "refuse-hold") {
        res.setHeader("connection", "close");
        server.close();
        res.end("{}");
        if (ping === "refuse-hold") {
          const until = Date.now() + 300;
          while (Date.now() < until) {
            // busy wait: the loop stays blocked after the answer, the listener is already closed
          }
        }
        return;
      }
      res.end("{}");
      return;
    }
    const step = steps[Math.min(next("put"), steps.length) - 1];
    if (step === "reset") req.socket.resetAndDestroy();
    else if (step === "hold") {
      const until = Date.now() + 1500;
      while (Date.now() < until) {
        // busy wait: the loop reads nothing, a later PUT stays in the accept backlog
      }
    } else if (step === "stall") setTimeout(() => res.end(JSON.stringify({ token: "late" })), 2500);
    else if (step === "ok") res.end(JSON.stringify({ token: "tok" }));
    else {
      res.statusCode = Number(step);
      res.end("refused by the stand-in");
    }
  });
  server.on("connection", (socket) => {
    sockets.set(socket, next("conn"));
  });
  process.once("SIGTERM", () => {
    if (!server.listening) process.exit(0);
    http
      .get({ host: "127.0.0.1", port, path: "/-/drain", agent: false })
      .on("error", () => process.exit(0));
  });
  server.listen(port, "127.0.0.1");
}
`;
