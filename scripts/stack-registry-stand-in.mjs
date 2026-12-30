/**
 * Stand-in registry run as `node -e <source> <ping> <counterDir> <put plan>`.
 * It reads its port from the config.json that withRegistry wrote in its working directory, and counts its own
 * launches and PUTs in `counterDir` (a directory of the test, so the counts survive the teardown of the temp dir).
 * ping: "serve" answers; "hang-first" does not listen on the first launch; "hang-always" never listens;
 * "exit" exits at once; "refuse" closes its listener and answers one ping with `connection: close`;
 * "refuse-hold" is "refuse" followed by a 300 ms block of the event loop, to make a late close certain.
 * put plan: a comma list of ok | late | reset | stall | hold | 401 | 503; the last entry repeats.
 * late answers like ok, 400 ms after it counted the PUT.
 * hold counts the PUT, then blocks the event loop without an answer until the file `release` exists in counterDir: the
 * PUTs sent meanwhile wait unread. After the bound (4th argument, in ms, 20000 by default) it names the file and exits 1.
 * Where a server listens, SIGTERM drains before exiting: the stand-in sends one request to its own port and exits (code 0)
 * from that request's handler, or at once when no listener is left. The accept backlog is FIFO, so every PUT written
 * before the signal is read, and counted, first.
 * stall never answers: a test bounds its wait for a client that lost its per-try limit.
 */
export const STAND_IN = `
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const [, ping, counterDir, plan, bound = "20000"] = process.argv;
function next(prefix) {
  const count = fs.readdirSync(counterDir).filter((name) => name.startsWith(prefix + "-")).length + 1;
  fs.writeFileSync(path.join(counterDir, prefix + "-" + count), String(process.pid));
  return count;
}
function waitForRelease() {
  const release = path.join(counterDir, "release");
  const deadline = performance.now() + Number(bound);
  const sleeper = new Int32Array(new SharedArrayBuffer(4));
  while (!fs.existsSync(release)) {
    if (performance.now() > deadline) {
      fs.writeSync(2, "stand-in waited " + bound + " ms for " + release + "\\n");
      process.exit(1);
    }
    Atomics.wait(sleeper, 0, 0, 10);
  }
}
const launch = next("launch");
if (ping === "exit") process.exit(3);
if (ping === "hang-always" || (ping === "hang-first" && launch === 1)) {
  setInterval(() => {}, 1000);
} else {
  const steps = plan.split(",");
  const port = Number(JSON.parse(fs.readFileSync("config.json", "utf8")).listen.split(":")[1]);
  const server = http.createServer((req, res) => {
    if (req.url === "/-/drain") {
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
    else if (step === "hold") waitForRelease();
    else if (step === "stall") return;
    else if (step === "ok") res.end(JSON.stringify({ token: "tok" }));
    else if (step === "late") setTimeout(() => res.end(JSON.stringify({ token: "tok" })), 400);
    else {
      res.statusCode = Number(step);
      res.end("refused by the stand-in");
    }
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

/**
 * Wait until `happened` is true. An event that never comes fails with its name.
 * It reads neither `Date.now` nor `AbortSignal.timeout`: a test may drive both.
 * @param {string} name
 * @param {() => boolean} happened
 * @param {number} [boundMs]
 */
export async function waitForStandIn(name, happened, boundMs = 20_000) {
  const deadline = performance.now() + boundMs;
  while (!happened()) {
    if (performance.now() > deadline) throw new Error(`waited ${boundMs} ms for ${name}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}
