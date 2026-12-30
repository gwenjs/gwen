import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { subscribe, unsubscribe } from "node:diagnostics_channel";
import { EventEmitter } from "node:events";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createConnection, createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  asUser,
  cachedPorts,
  installed,
  packTarball,
  run,
  verdaccioStandIn,
  writeProject,
} from "./fixtures/stack-mini-registry.mjs";
import { packFramework } from "./stack/pack.mjs";
import {
  assertNoGwenjsUplink,
  buildConfig,
  installSatellite,
  packSatellite,
  parseRunArgs,
  pinGwenjsRanges,
  publishSatellites,
  publishTarballs,
  ruleFor,
  withRegistry,
  withRepoCheckout,
} from "./stack/registry.mjs";
import {
  git,
  initRepo,
  pingOutcome,
  processState,
  waitForDeadProcess,
  writeWorkspace,
} from "./stack/test-support.mjs";
import { STAND_IN, waitForStandIn } from "./stack-registry-stand-in.mjs";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const registryScript = join(repoRoot, "scripts/stack/registry.mjs");
const bin = process.env.GWEN_STACK_VERDACCIO;
const live = { skip: bin ? false : "set GWEN_STACK_VERDACCIO to a verdaccio binary" };
const stamp = "1.0.0-integration.20260102030405.gabc1234";

/**
 * @param {string} registry
 * @param {string} path
 */
function registryPath(registry, path) {
  return `${registry.replace(/\/$/, "")}/${path}`;
}

/**
 * @param {string} url
 */
async function assertPingRefused(url) {
  assert.equal(await pingOutcome(url), "ECONNREFUSED");
}

/**
 * @param {string} file
 */
function killPidFile(file) {
  try {
    const pid = Number(readFileSync(file, "utf8"));
    if (pid > 0) {
      try {
        process.kill(-pid, "SIGKILL");
      } catch {
        // The group is already gone.
      }
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        // The process is already gone.
      }
    }
  } catch {
    // The pid file was never written.
  }
}

/**
 * @param {string} url
 */
function killListeners(url) {
  let port = "";
  try {
    port = new URL(url).port;
  } catch {
    return;
  }
  if (!port) return;
  const result = spawnSync("lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-t"], {
    encoding: "utf8",
  });
  for (const line of (result.stdout || "").split("\n")) {
    const pid = Number(line);
    if (pid > 0) {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        // The listener is already gone.
      }
    }
  }
}

/**
 * @param {string} messagePrefix
 */
/**
 * @param {string} dir
 * @param {string[]} args
 * @returns {string}
 */
function gitClean(dir, args) {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (key.startsWith("GIT_")) delete env[key];
  }
  env.GIT_TERMINAL_PROMPT = "0";
  const result = spawnSync("git", args, { cwd: dir, encoding: "utf8", env });
  if (result.status !== 0) {
    throw new Error((result.stderr || result.stdout || "git failed").trim());
  }
  return (result.stdout || "").trim();
}

/**
 * @param {Record<string, string | undefined>} saved
 */
function restoreEnv(saved) {
  for (const key of Object.keys(saved)) {
    const value = saved[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

function startsWith(messagePrefix) {
  return (error) => {
    assert.equal(error instanceof Error, true);
    assert.equal(error.message.startsWith(messagePrefix), true);
    return true;
  };
}

/**
 * @returns {{ root: string, out: string, tarball: string }}
 */
function packCoreFixture() {
  const root = mkdtempSync(join(tmpdir(), "gwen-stack-"));
  const out = mkdtempSync(join(tmpdir(), "gwen-stack-"));
  writeWorkspace(root, [
    {
      dir: "core",
      name: "@gwenjs/stack-fixture-core",
      body: 'module.exports = "stack-fixture-ok";\n',
    },
  ]);
  packFramework({ root, out, version: stamp });
  const manifest = JSON.parse(readFileSync(join(out, "stack-manifest.json"), "utf8"));
  const file = manifest.packages[0].file;
  return { root, out, tarball: join(out, "tarballs", file) };
}

test("registry refuses an uplink for @gwenjs/*", () => {
  const config = buildConfig({ storage: join(tmpdir(), "gwen-stack-storage"), port: 4999 });
  const coreRule = ruleFor(config, "@gwenjs/core");
  assert.equal(Object.hasOwn(coreRule ?? {}, "proxy"), false);
  assert.equal(ruleFor(config, "lodash")?.proxy, "npmjs");
  const scopedProxy = {
    packages: {
      "@gwenjs/*": { access: "$all", publish: "$authenticated", proxy: "npmjs" },
      "**": { access: "$all", publish: "$authenticated", proxy: "npmjs" },
    },
  };
  assert.throws(() => assertNoGwenjsUplink(scopedProxy), startsWith("STACK:UPLINK_FOR_GWENJS"));
  const starFirst = {
    packages: {
      "**": { access: "$all", publish: "$authenticated", proxy: "npmjs" },
      "@gwenjs/*": { access: "$all", publish: "$authenticated" },
    },
  };
  assert.throws(() => assertNoGwenjsUplink(starFirst), startsWith("STACK:UPLINK_FOR_GWENJS"));
  const kitBefore = {
    packages: {
      "@gwenjs/kit": { access: "$all", publish: "$all", proxy: "npmjs" },
      "@gwenjs/*": { access: "$all", publish: "$authenticated" },
    },
  };
  assert.throws(
    () => assertNoGwenjsUplink(kitBefore),
    (error) => {
      assert.equal(error instanceof Error, true);
      assert.equal(error.message.startsWith("STACK:UPLINK_FOR_GWENJS"), true);
      assert.equal(error.message.includes("@gwenjs/kit"), true);
      return true;
    },
  );
});

test("the registry binds 127.0.0.1 only", () => {
  const config = buildConfig({ storage: join(tmpdir(), "gwen-stack-storage"), port: 4999 });
  assert.equal(config.listen, "127.0.0.1:4999");
  assert.throws(
    () =>
      buildConfig({ storage: join(tmpdir(), "gwen-stack-storage"), port: 4999, host: "0.0.0.0" }),
    startsWith("STACK:NON_LOOPBACK"),
  );
});

test(
  "a published tarball installs from the ephemeral registry and the registry is gone afterwards",
  live,
  async () => {
    const fixture = packCoreFixture();
    /** @type {string | undefined} */
    let storage;
    /** @type {string | undefined} */
    let url;
    try {
      assert.equal(existsSync(join(fixture.out, "stack-manifest.json")), true);
      await withRegistry({ bin }, async (ctx) => {
        assert.equal(typeof ctx?.url, "string");
        assert.equal(typeof ctx?.storage, "string");
        url = ctx.url;
        storage = ctx.storage;
        publishTarballs({ url: ctx.url, npmrc: ctx.npmrc, tarballs: [fixture.tarball] });
        const response = await fetch(registryPath(ctx.url, "@gwenjs%2fstack-fixture-core"), {
          headers: { accept: "application/json" },
        });
        assert.equal(response.status, 200);
        const body = await response.json();
        assert.equal(body.versions?.[stamp]?.version, stamp);
      });
      assert.equal(typeof storage, "string");
      assert.equal(existsSync(storage), false);
      assert.equal(typeof url, "string");
      await assertPingRefused(url);
    } finally {
      rmSync(fixture.root, { recursive: true, force: true });
      rmSync(fixture.out, { recursive: true, force: true });
    }
  },
);

test(
  "withRegistry tears down and rethrows the original error when the callback throws",
  live,
  async () => {
    /** @type {string | undefined} */
    let storage;
    /** @type {string | undefined} */
    let url;
    const boom = new Error("boom");
    await assert.rejects(
      () =>
        withRegistry({ bin }, async (ctx) => {
          assert.equal(typeof ctx?.url, "string");
          assert.equal(typeof ctx?.storage, "string");
          storage = ctx.storage;
          url = ctx.url;
          throw boom;
        }),
      (error) => {
        assert.equal(error, boom);
        return true;
      },
    );
    assert.equal(typeof storage, "string");
    assert.equal(existsSync(storage), false);
    assert.equal(typeof url, "string");
    await assertPingRefused(url);
  },
);

test("an @gwenjs package that was never published is a 404 and is not proxied", live, async () => {
  await withRegistry({ bin }, async (ctx) => {
    assert.equal(typeof ctx?.url, "string");
    const response = await fetch(registryPath(ctx.url, "@gwenjs%2fcore"), {
      headers: { accept: "application/json" },
    });
    assert.equal(response.status, 404);
  });
});

test("publishing the same tarball twice fails with STACK:PUBLISH_FAILED", live, async () => {
  const fixture = packCoreFixture();
  try {
    assert.equal(existsSync(fixture.tarball), true);
    await withRegistry({ bin }, async (ctx) => {
      assert.equal(typeof ctx?.url, "string");
      publishTarballs({ url: ctx.url, npmrc: ctx.npmrc, tarballs: [fixture.tarball] });
      assert.throws(
        () => publishTarballs({ url: ctx.url, npmrc: ctx.npmrc, tarballs: [fixture.tarball] }),
        startsWith("STACK:PUBLISH_FAILED"),
      );
    });
  } finally {
    rmSync(fixture.root, { recursive: true, force: true });
    rmSync(fixture.out, { recursive: true, force: true });
  }
});

test(
  "installSatellite pins @gwenjs ranges to the stack version, installs from the registry and runs the commands",
  live,
  async () => {
    const fixture = packCoreFixture();
    const satellite = mkdtempSync(join(tmpdir(), "gwen-stack-"));
    const marker = join(satellite, "observed.txt");
    try {
      writeFileSync(
        join(satellite, "package.json"),
        `${JSON.stringify(
          {
            name: "stack-satellite",
            version: "0.0.0",
            private: true,
            devDependencies: { "@gwenjs/stack-fixture-core": "^0.1.0" },
          },
          null,
          2,
        )}\n`,
      );
      assert.equal(existsSync(fixture.tarball), true);
      await withRegistry({ bin }, async (ctx) => {
        assert.equal(typeof ctx?.url, "string");
        publishTarballs({ url: ctx.url, npmrc: ctx.npmrc, tarballs: [fixture.tarball] });
        await installSatellite({
          dir: satellite,
          url: ctx.url,
          version: stamp,
          cacheDir: ctx.cacheDir,
          command:
            "node -e \"const fs=require('node:fs'); const v=require('@gwenjs/stack-fixture-core'); fs.writeFileSync('observed.txt', String(v))\"",
        });
      });
      const satellitePackage = JSON.parse(readFileSync(join(satellite, "package.json"), "utf8"));
      assert.equal(satellitePackage.devDependencies["@gwenjs/stack-fixture-core"], stamp);
      const installed = JSON.parse(
        readFileSync(
          join(satellite, "node_modules/@gwenjs/stack-fixture-core/package.json"),
          "utf8",
        ),
      );
      assert.equal(installed.version, stamp);
      assert.equal(readFileSync(marker, "utf8"), "stack-fixture-ok");
    } finally {
      rmSync(fixture.root, { recursive: true, force: true });
      rmSync(fixture.out, { recursive: true, force: true });
      rmSync(satellite, { recursive: true, force: true });
    }
  },
);

test(
  "a failing satellite command throws STACK:SATELLITE_FAILED and the registry is still torn down",
  live,
  async () => {
    const satellite = mkdtempSync(join(tmpdir(), "gwen-stack-"));
    /** @type {string | undefined} */
    let url;
    try {
      writeFileSync(
        join(satellite, "package.json"),
        `${JSON.stringify({ name: "stack-satellite", version: "0.0.0", private: true }, null, 2)}\n`,
      );
      await assert.rejects(
        () =>
          withRegistry({ bin }, async (ctx) => {
            assert.equal(typeof ctx?.url, "string");
            url = ctx.url;
            await installSatellite({
              dir: satellite,
              url: ctx.url,
              version: stamp,
              cacheDir: ctx.cacheDir,
              command: 'node -e "process.exit(3)"',
            });
          }),
        (error) => {
          assert.equal(error instanceof Error, true);
          assert.equal(error.message.startsWith("STACK:SATELLITE_FAILED"), true);
          assert.equal(error.message.includes("process.exit(3)"), true);
          return true;
        },
      );
      assert.equal(typeof url, "string");
      await assertPingRefused(url);
    } finally {
      rmSync(satellite, { recursive: true, force: true });
    }
  },
);

test(
  "the CLI exits 1 and prints the failing command when a satellite command fails",
  live,
  async () => {
    const fixture = packCoreFixture();
    const satellite = mkdtempSync(join(tmpdir(), "gwen-stack-"));
    try {
      writeFileSync(
        join(satellite, "package.json"),
        `${JSON.stringify({ name: "stack-satellite", version: "0.0.0", private: true }, null, 2)}\n`,
      );
      assert.equal(existsSync(join(fixture.out, "stack-manifest.json")), true);
      const result = spawnSync(
        process.execPath,
        [
          registryScript,
          "run",
          "--out",
          fixture.out,
          "--satellite",
          satellite,
          "--cmd",
          'node -e "process.exit(3)"',
        ],
        { encoding: "utf8", env: process.env },
      );
      assert.equal(result.status, 1);
      assert.equal(result.stderr.includes("STACK:SATELLITE_FAILED"), true);
      assert.equal(result.stderr.includes("process.exit(3)"), true);
    } finally {
      rmSync(fixture.root, { recursive: true, force: true });
      rmSync(fixture.out, { recursive: true, force: true });
      rmSync(satellite, { recursive: true, force: true });
    }
  },
);

test("withRepoCheckout clones the requested branch and removes the temp dir", async () => {
  const source = mkdtempSync(join(tmpdir(), "gwen-stack-"));
  try {
    initRepo(source);
    writeFileSync(join(source, "marker.txt"), "main\n");
    git(source, ["add", "marker.txt"]);
    git(source, ["commit", "-m", "main"]);
    git(source, ["checkout", "-b", "integration/hooks"]);
    writeFileSync(join(source, "marker.txt"), "hooks\n");
    git(source, ["add", "marker.txt"]);
    git(source, ["commit", "-m", "hooks"]);
    git(source, ["checkout", "main"]);
    /** @type {string | undefined} */
    let checkout;
    /** @type {string | undefined} */
    let branch;
    /** @type {string | undefined} */
    let marker;
    await withRepoCheckout({ repo: source, branch: "integration/hooks" }, (dir) => {
      assert.equal(typeof dir, "string");
      checkout = dir;
      branch = git(dir, ["rev-parse", "--abbrev-ref", "HEAD"]);
      marker = readFileSync(join(dir, "marker.txt"), "utf8");
    });
    assert.equal(branch, "integration/hooks");
    assert.equal(marker, "hooks\n");
    assert.equal(typeof checkout, "string");
    assert.equal(existsSync(checkout), false);
  } finally {
    rmSync(source, { recursive: true, force: true });
  }
});

test("withRepoCheckout rethrows a falsy rejection", async () => {
  const source = mkdtempSync(join(tmpdir(), "gwen-stack-"));
  try {
    initRepo(source);
    writeFileSync(join(source, "marker.txt"), "one\n");
    git(source, ["add", "marker.txt"]);
    git(source, ["commit", "-m", "one"]);
    await assert.rejects(
      () =>
        withRepoCheckout({ repo: source, branch: "main" }, () => {
          throw 0;
        }),
      (error) => {
        assert.equal(error, 0);
        return true;
      },
    );
  } finally {
    rmSync(source, { recursive: true, force: true });
  }
});

test("withRepoCheckout does not treat a dashed repository as a git option", async () => {
  const marker = join(tmpdir(), `gwen-stack-upload-${process.pid}`);
  const repo = `--upload-pack=touch ${marker}`;
  try {
    await assert.rejects(
      () => withRepoCheckout({ repo, branch: "integration/hooks" }, () => {}),
      (error) => {
        assert.equal(error instanceof Error, true);
        assert.equal(error.message.startsWith("STACK:CLONE_FAILED"), true);
        assert.equal(error.message.includes(repo), true);
        return true;
      },
    );
    assert.equal(existsSync(marker), false);
  } finally {
    rmSync(marker, { force: true });
  }
});

test("withRepoCheckout ignores a GIT_DIR inherited from a git hook", async () => {
  const source = mkdtempSync(join(tmpdir(), "gwen-stack-"));
  const decoy = mkdtempSync(join(tmpdir(), "gwen-stack-decoy-"));
  const saved = {
    GIT_DIR: process.env.GIT_DIR,
    GIT_INDEX_FILE: process.env.GIT_INDEX_FILE,
  };
  try {
    gitClean(source, ["init", "-b", "main"]);
    gitClean(source, ["config", "user.email", "stack@example.com"]);
    gitClean(source, ["config", "user.name", "stack"]);
    writeFileSync(join(source, "marker.txt"), "main\n");
    gitClean(source, ["add", "marker.txt"]);
    gitClean(source, ["commit", "-m", "main"]);
    gitClean(source, ["checkout", "-b", "integration/hooks"]);
    writeFileSync(join(source, "marker.txt"), "hooks\n");
    gitClean(source, ["add", "marker.txt"]);
    gitClean(source, ["commit", "-m", "hooks"]);
    gitClean(source, ["checkout", "main"]);
    process.env.GIT_DIR = decoy;
    process.env.GIT_INDEX_FILE = join(decoy, "index");
    let marker = "";
    await withRepoCheckout({ repo: source, branch: "integration/hooks" }, (dir) => {
      marker = readFileSync(join(dir, "marker.txt"), "utf8");
    });
    assert.equal(marker, "hooks\n");
    assert.deepEqual(readdirSync(decoy), []);
  } finally {
    restoreEnv(saved);
    rmSync(source, { recursive: true, force: true });
    rmSync(decoy, { recursive: true, force: true });
  }
});

test("withRegistry fails fast when the registry process dies from a signal", async () => {
  const dir = mkdtempSync(join(tmpdir(), "gwen-stack-"));
  const script = join(dir, "die.mjs");
  writeFileSync(script, 'process.kill(process.pid, "SIGKILL");\n');
  try {
    await assert.rejects(
      () => withRegistry({ command: process.execPath, args: [script] }, () => {}),
      (error) => {
        assert.equal(error instanceof Error, true);
        assert.equal(error.message.startsWith("STACK:REGISTRY_EXIT"), true);
        return true;
      },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// The child ignores SIGTERM and stays in the leader's process group.
test("withRegistry kills the process group when the leader exits and a child ignores SIGTERM", async () => {
  const dir = mkdtempSync(join(tmpdir(), "gwen-stack-"));
  const serverPid = join(dir, "server.pid");
  const leaderPid = join(dir, "leader.pid");
  const serverScript = join(dir, "server.mjs");
  writeFileSync(
    serverScript,
    `import { createServer } from "node:http";
import { readFileSync, writeFileSync } from "node:fs";
process.on("SIGTERM", () => {});
process.on("SIGHUP", () => {});
process.on("SIGINT", () => {});
writeFileSync(${JSON.stringify(serverPid)}, String(process.pid));
const config = JSON.parse(readFileSync("config.json", "utf8"));
const port = Number(String(config.listen).split(":").pop());
const server = createServer((req, res) => {
  const url = req.url ?? "";
  const send = (status, body) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(body);
  };
  if (req.method === "GET" && url.startsWith("/-/ping")) {
    send(200, "{}");
    return;
  }
  if (req.method === "PUT" && url.includes("/-/user/")) {
    req.on("data", () => {});
    req.on("end", () => send(201, JSON.stringify({ token: "stand-in" })));
    return;
  }
  send(404, "{}");
});
server.listen(port, "127.0.0.1");
`,
  );
  writeFileSync(
    join(dir, "leader.mjs"),
    `import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
writeFileSync(${JSON.stringify(leaderPid)}, String(process.pid));
const child = spawn(process.execPath, [${JSON.stringify(serverScript)}], {
  detached: false,
  stdio: "ignore",
});
child.unref();
process.on("SIGTERM", () => {
  process.exit(0);
});
setInterval(() => {}, 1000);
`,
  );
  /** @type {string | undefined} */
  let url;
  try {
    await withRegistry(
      { command: process.execPath, args: [join(dir, "leader.mjs")] },
      async (ctx) => {
        assert.equal(typeof ctx?.url, "string");
        url = ctx.url;
        const response = await fetch(registryPath(ctx.url, "-/ping"));
        assert.equal(response.status, 200);
      },
    );
    assert.equal(typeof url, "string");
    await assertPingRefused(url);
  } finally {
    killPidFile(leaderPid);
    killPidFile(serverPid);
    rmSync(dir, { recursive: true, force: true });
  }
});

/**
 * @returns {Promise<number>}
 */
function freeLoopbackPort() {
  return new Promise((resolve, reject) => {
    const server = createNetServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close();
        reject(new Error("no loopback port"));
        return;
      }
      const { port } = address;
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}

/**
 * A stand-in registry in its own process, once it listens on `port`. The caller kills it.
 * @param {number} port
 */
async function spawnListener(port) {
  const child = spawn(
    process.execPath,
    [
      "-e",
      `require("node:http").createServer((q, r) => r.end("{}")).listen(${port}, "127.0.0.1", () => console.log("ready"))`,
    ],
    { stdio: ["ignore", "pipe", "ignore"] },
  );
  await new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", () => reject(new Error("the stand-in registry exited before it listened")));
    child.stdout.once("data", resolve);
  });
  return child;
}

test("the refused-registry check does not reuse a socket the dead server left in the pool", async () => {
  const port = await freeLoopbackPort();
  const url = `http://127.0.0.1:${port}/`;
  const child = await spawnListener(port);
  try {
    for (let ping = 0; ping < 2; ping += 1) {
      const response = await fetch(registryPath(url, "-/ping"));
      assert.equal(await response.text(), "{}");
    }
    child.kill("SIGKILL");
    // Block the loop until the child is dead: its FIN is queued and this process has not read it,
    // as when the event loop was busy at the moment the server died.
    waitForDeadProcess(child.pid);
    await assertPingRefused(url);
    await assertPingRefused(url);
  } finally {
    child.kill("SIGKILL");
  }
});

/**
 * @param {string[]} states
 * @returns {{ readState: () => string, reads: () => number }}
 */
function scriptedStates(states) {
  let reads = 0;
  return {
    reads: () => reads,
    readState: () => {
      const state = states[reads] ?? assert.fail("read past the scripted states");
      reads += 1;
      return state;
    },
  };
}

test("waitForDeadProcess returns only when the process is gone or a zombie with no other thread", () => {
  const ending = scriptedStates(["Sl", "Zl", "Zl", "Z"]);
  const gone = scriptedStates([""]);
  assert.deepEqual(
    {
      ending: [waitForDeadProcess(1, { readState: ending.readState }), ending.reads()],
      gone: [waitForDeadProcess(1, { readState: gone.readState }), gone.reads()],
    },
    { ending: [undefined, 4], gone: [undefined, 1] },
  );
});

test("waitForDeadProcess fails with the state of a process still not dead at the limit", () => {
  // The clock after each read: just under the limit, at the limit, then far past it.
  const times = [4999, 5000];
  let time = 0;
  let reads = 0;
  const readState = () => {
    time = times[reads] ?? time + 5000;
    reads += 1;
    return "Zl";
  };
  assert.throws(() => waitForDeadProcess(1, { readState, now: () => time }), /still alive: Zl$/);
  assert.equal(reads, 2);
});

// The main thread ends alone and a second one keeps the listening socket: `Zl` until a SIGKILL.
const HALF_DEAD_SERVER = `
import ctypes, platform, socket, threading, time
server = socket.create_server(("127.0.0.1", 0))
threading.Thread(target=time.sleep, args=(600,)).start()
print(server.getsockname()[1], flush=True)
ctypes.CDLL(None).syscall({"x86_64": 60, "aarch64": 93}[platform.machine()], 0)
`;

test(
  "a killed server with slow threads refuses the first ping once the wait returns",
  { skip: process.platform === "linux" ? false : "needs python3 and a Zl state: Linux only" },
  async () => {
    const child = spawn("python3", ["-c", HALF_DEAD_SERVER], {
      stdio: ["ignore", "pipe", "inherit"],
    });
    try {
      /** @type {number} */
      const port = await new Promise((resolve, reject) => {
        child.once("error", reject);
        child.once("exit", () => reject(new Error("the server exited before it listened")));
        child.stdout.once("data", (data) => resolve(Number(data)));
      });
      /** @type {string[]} */
      const states = [];
      /** @param {string} state */
      const hasLiveThreads = (state) => state.startsWith("Z") && state.includes("l");
      /** @type {typeof processState} */
      const readState = (id) => {
        // Killed on the read after `Zl`, not on it: a wait that returns at `Zl` leaves the port open.
        if (states.some(hasLiveThreads)) child.kill("SIGKILL");
        const state = processState(id);
        states.push(state);
        return state;
      };
      /** @type {unknown} */
      let failure;
      try {
        waitForDeadProcess(child.pid, { readState });
      } catch (error) {
        failure = error;
      }
      // Checked first: a server never read as `Zl` is never killed, and the states say why.
      assert.ok(states.some(hasLiveThreads), `no Zl state was read: ${states.join(" ")}`);
      if (failure) throw failure;
      await assertPingRefused(`http://127.0.0.1:${port}/`);
    } finally {
      child.kill("SIGKILL");
    }
  },
);

test("assertPingRefused fails with CONNECTED when something still listens", async () => {
  const listener = createNetServer((socket) => {
    socket.destroy();
  });
  try {
    await new Promise((resolve, reject) => {
      listener.once("error", reject);
      listener.listen(0, "127.0.0.1", resolve);
    });
    const address = listener.address();
    assert.ok(address && typeof address !== "string", "the live listener has no port");
    await assert.rejects(() => assertPingRefused(`http://127.0.0.1:${address.port}/`), /CONNECTED/);
  } finally {
    await new Promise((resolve) => listener.close(resolve));
  }
});

test(
  "a satellite command that prints more than 2 MiB and exits 0 does not fail",
  { ...live, timeout: 60_000 },
  async () => {
    const satellite = mkdtempSync(join(tmpdir(), "gwen-stack-"));
    const runner = join(satellite, "runner.mjs");
    const command = `node -e "process.stdout.write('x'.repeat(3*1024*1024))"`;
    writeFileSync(
      runner,
      `import { installSatellite, withRegistry } from ${JSON.stringify(registryScript)};
const dir = process.argv[2];
const version = process.argv[3];
await withRegistry({ bin: process.env.GWEN_STACK_VERDACCIO }, async (ctx) => {
  await installSatellite({ dir, ...ctx, version, command: ${JSON.stringify(command)} });
});
`,
    );
    try {
      writeFileSync(
        join(satellite, "package.json"),
        `${JSON.stringify({ name: "stack-satellite", version: "0.0.0", private: true }, null, 2)}\n`,
      );
      const result = spawnSync(process.execPath, [runner, satellite, stamp], {
        encoding: "utf8",
        env: process.env,
        stdio: ["ignore", "ignore", "pipe"],
        timeout: 30_000,
      });
      assert.equal(result.status, 0, (result.stderr || "").slice(0, 200));
    } finally {
      rmSync(satellite, { recursive: true, force: true });
    }
  },
);

test("the CLI runs a satellite command, writes its marker and shows its stdout", live, async () => {
  const fixture = packCoreFixture();
  const satellite = mkdtempSync(join(tmpdir(), "gwen-stack-"));
  try {
    writeFileSync(
      join(satellite, "package.json"),
      `${JSON.stringify({ name: "stack-satellite", version: "0.0.0", private: true }, null, 2)}\n`,
    );
    writeFileSync(
      join(satellite, "show.mjs"),
      'import { writeFileSync } from "node:fs";\nwriteFileSync("marker.txt", "ran");\nconsole.log("satellite-stdout-marker");\n',
    );
    const result = spawnSync(
      process.execPath,
      [
        registryScript,
        "run",
        "--out",
        fixture.out,
        "--satellite",
        satellite,
        "--cmd",
        "node show.mjs",
      ],
      { encoding: "utf8", env: process.env, maxBuffer: 8 * 1024 * 1024 },
    );
    assert.equal(result.status, 0);
    assert.equal(readFileSync(join(satellite, "marker.txt"), "utf8"), "ran");
    assert.equal(result.stdout.includes("satellite-stdout-marker"), true);
  } finally {
    rmSync(fixture.root, { recursive: true, force: true });
    rmSync(fixture.out, { recursive: true, force: true });
    rmSync(satellite, { recursive: true, force: true });
  }
});

test("the CLI runs the command in the cloned branch and removes the clone", live, async () => {
  const fixture = packCoreFixture();
  const source = mkdtempSync(join(tmpdir(), "gwen-stack-"));
  try {
    initRepo(source);
    writeFileSync(
      join(source, "package.json"),
      `${JSON.stringify({ name: "stack-satellite", version: "0.0.0", private: true }, null, 2)}\n`,
    );
    writeFileSync(
      join(source, "print.mjs"),
      'import { readFileSync } from "node:fs";\nprocess.stdout.write(readFileSync("marker.txt", "utf8"));\nprocess.stdout.write(`CWD:${process.cwd()}\\n`);\n',
    );
    writeFileSync(join(source, "marker.txt"), "main-marker\n");
    git(source, ["add", "package.json", "print.mjs", "marker.txt"]);
    git(source, ["commit", "-m", "main"]);
    git(source, ["checkout", "-b", "integration/hooks"]);
    writeFileSync(join(source, "marker.txt"), "hooks-marker\n");
    git(source, ["add", "marker.txt"]);
    git(source, ["commit", "-m", "hooks"]);
    git(source, ["checkout", "main"]);
    const result = spawnSync(
      process.execPath,
      [
        registryScript,
        "run",
        "--out",
        fixture.out,
        "--repo",
        source,
        "--branch",
        "integration/hooks",
        "--cmd",
        "node print.mjs",
      ],
      { encoding: "utf8", env: process.env, maxBuffer: 8 * 1024 * 1024 },
    );
    assert.equal(result.status, 0);
    assert.equal(result.stdout.includes("hooks-marker"), true);
    const cwdLine = result.stdout.split("\n").find((line) => line.startsWith("CWD:"));
    assert.equal(typeof cwdLine, "string");
    const cwd = (cwdLine ?? "").slice("CWD:".length);
    assert.equal(cwd.length > 0, true);
    assert.equal(existsSync(cwd), false);
  } finally {
    rmSync(fixture.root, { recursive: true, force: true });
    rmSync(fixture.out, { recursive: true, force: true });
    rmSync(source, { recursive: true, force: true });
  }
});

test("the CLI tears the registry down on SIGINT and exits 130", live, async () => {
  const fixture = packCoreFixture();
  const satellite = mkdtempSync(join(tmpdir(), "gwen-stack-"));
  /** @type {import("node:child_process").ChildProcess | undefined} */
  let cli;
  /** @type {string | undefined} */
  let url;
  try {
    writeFileSync(
      join(satellite, "package.json"),
      `${JSON.stringify({ name: "stack-satellite", version: "0.0.0", private: true }, null, 2)}\n`,
    );
    cli = spawn(
      process.execPath,
      [
        registryScript,
        "run",
        "--out",
        fixture.out,
        "--satellite",
        satellite,
        "--cmd",
        'node -e "setTimeout(()=>{},60000)"',
      ],
      { env: process.env },
    );
    let stderr = "";
    const waited = await new Promise((resolve) => {
      const timer = setTimeout(() => resolve(""), 25000);
      const take = () => {
        const found = /STACK:REGISTRY_URL (http:\/\/\S+)/.exec(stderr);
        if (!found?.[1]) return;
        clearTimeout(timer);
        resolve(found[1]);
      };
      cli?.stderr?.on("data", (chunk) => {
        stderr += chunk;
        take();
      });
      cli?.once("exit", () => {
        clearTimeout(timer);
        resolve("");
      });
      cli?.once("error", () => {
        clearTimeout(timer);
        resolve("");
      });
    });
    assert.equal(waited.startsWith("http://127.0.0.1:"), true, stderr.slice(-300));
    url = waited;
    assert.equal(typeof cli.pid, "number");
    process.kill(cli.pid, "SIGINT");
    const exitCode = await new Promise((resolve) => {
      if (cli?.exitCode !== null && cli?.exitCode !== undefined) resolve(cli.exitCode);
      else cli?.once("exit", (code) => resolve(code));
    });
    assert.equal(exitCode, 130);
    await assertPingRefused(url);
  } finally {
    if (cli?.pid) {
      try {
        process.kill(-cli.pid, "SIGKILL");
      } catch {
        // The CLI group is already gone.
      }
      try {
        process.kill(cli.pid, "SIGKILL");
      } catch {
        // The CLI is already gone.
      }
    }
    if (url) killListeners(url);
    spawnSync("pkill", ["-f", "setTimeout(()=>{},60000)"]);
    rmSync(fixture.root, { recursive: true, force: true });
    rmSync(fixture.out, { recursive: true, force: true });
    rmSync(satellite, { recursive: true, force: true });
  }
});

/**
 * @param {string[]} args
 */
function spawnRegistry(args) {
  return spawnSync(process.execPath, [registryScript, ...args], {
    encoding: "utf8",
    env: process.env,
  });
}

/**
 * @param {string} url
 * @param {string} name
 */
async function packageDocument(url, name) {
  const response = await fetch(registryPath(url, name.replace("/", "%2f")), {
    headers: { accept: "application/json" },
  });
  assert.equal(response.status, 200, name);
  return response.json();
}

test("publish sends every packed tarball to the registry named by --registry", live, async () => {
  const root = mkdtempSync(join(tmpdir(), "gwen-stack-"));
  const out = mkdtempSync(join(tmpdir(), "gwen-stack-"));
  try {
    writeWorkspace(root, [
      { dir: "core", name: "@gwenjs/stack-fixture-core" },
      { dir: "kit", name: "@gwenjs/stack-fixture-kit" },
    ]);
    packFramework({ root, out, version: stamp });
    const manifest = JSON.parse(readFileSync(join(out, "stack-manifest.json"), "utf8"));
    await withRegistry({ bin }, async (ctx) => {
      const result = spawnRegistry(["publish", "--out", out, "--registry", ctx.url]);
      assert.equal(result.status, 0, `${result.stderr}${result.stdout}`);
      for (const pkg of manifest.packages) {
        const body = await packageDocument(ctx.url, pkg.name);
        assert.equal(body.versions?.[stamp]?.version, stamp, pkg.name);
      }
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(out, { recursive: true, force: true });
  }
});

test("publish without --out exits 1 with STACK:INVALID_ARG: --out", () => {
  const result = spawnRegistry(["publish"]);
  assert.equal(result.status, 1);
  assert.equal(result.stderr.includes("STACK:INVALID_ARG: --out"), true);
});

test("publish twice to the same registry succeeds", live, async () => {
  const root = mkdtempSync(join(tmpdir(), "gwen-stack-"));
  const firstOut = mkdtempSync(join(tmpdir(), "gwen-stack-"));
  const secondOut = mkdtempSync(join(tmpdir(), "gwen-stack-"));
  const second = "1.0.0-integration.20260102030406.gabc1235";
  try {
    writeWorkspace(root, [{ dir: "core", name: "@gwenjs/stack-fixture-core" }]);
    packFramework({ root, out: firstOut, version: stamp });
    packFramework({ root, out: secondOut, version: second });
    await withRegistry({ bin }, async (ctx) => {
      const first = spawnRegistry(["publish", "--out", firstOut, "--registry", ctx.url]);
      assert.equal(first.status, 0, `${first.stderr}${first.stdout}`);
      const again = spawnRegistry(["publish", "--out", secondOut, "--registry", ctx.url]);
      assert.equal(again.status, 0, `${again.stderr}${again.stdout}`);
      const body = await packageDocument(ctx.url, "@gwenjs/stack-fixture-core");
      assert.equal(body.versions?.[stamp]?.version, stamp);
      assert.equal(body.versions?.[second]?.version, second);
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(firstOut, { recursive: true, force: true });
    rmSync(secondOut, { recursive: true, force: true });
  }
});

const publishedVersions = { "@gwenjs/input": "0.1.2", "@gwenjs/renderer-html": "0.3.0" };

test("pinGwenjsRanges pins a published satellite to its own version and the framework to the stamp", () => {
  const json = pinGwenjsRanges(
    {
      dependencies: { "@gwenjs/core": "^0.2.2", "@gwenjs/input": "^0.1.1", "left-pad": "^1.3.0" },
      devDependencies: { "@gwenjs/kit": "^0.2.1", "@gwenjs/renderer-html": "^0.2.0" },
    },
    { version: stamp, versions: publishedVersions },
  );
  assert.deepEqual(json.dependencies, {
    "@gwenjs/core": stamp,
    "@gwenjs/input": "0.1.2",
    "left-pad": "^1.3.0",
  });
  assert.deepEqual(json.devDependencies, {
    "@gwenjs/kit": stamp,
    "@gwenjs/renderer-html": "0.3.0",
  });
});

test("pinGwenjsRanges leaves peerDependencies as the satellite declares them", () => {
  const json = pinGwenjsRanges(
    {
      devDependencies: { "@gwenjs/core": "^0.2.2" },
      peerDependencies: { "@gwenjs/core": "^1.0.0-alpha.0", "@gwenjs/schema": "^0.1.1" },
    },
    { version: stamp, versions: publishedVersions },
  );
  assert.deepEqual(json.peerDependencies, {
    "@gwenjs/core": "^1.0.0-alpha.0",
    "@gwenjs/schema": "^0.1.1",
  });
  assert.equal(json.devDependencies?.["@gwenjs/core"], stamp);
});

test("parseRunArgs collects every --publish repository and defaults its branch to integration/hooks", () => {
  /** @type {ReturnType<typeof parseRunArgs> | undefined} */
  let parsed;
  assert.doesNotThrow(() => {
    parsed = parseRunArgs([
      "run",
      "--out",
      "stack",
      "--publish",
      "https://github.com/gwenjs/input",
      "--publish",
      "https://github.com/gwenjs/camera2D",
      "--satellite",
      "playground",
    ]);
  });
  assert.deepEqual(parsed?.publish, [
    "https://github.com/gwenjs/input",
    "https://github.com/gwenjs/camera2D",
  ]);
  assert.equal(parsed?.publishBranch, "integration/hooks");
  assert.equal(
    parseRunArgs(["--out", "s", "--satellite", "p", "--publish-branch", "x"]).publishBranch,
    "x",
  );
});

/**
 * A satellite repository: with no dependency pnpm install needs no registry, `pnpm build` writes dist/.
 * @param {string} dir
 * @param {string} name
 * @param {string} version
 * @param {Record<string, string>} [devDependencies]
 */
function writeSatelliteRepo(dir, name, version, devDependencies) {
  initRepo(dir);
  writeFileSync(
    join(dir, "package.json"),
    `${JSON.stringify(
      {
        name,
        version,
        files: ["dist"],
        scripts: {
          build:
            "node -e \"require('node:fs').mkdirSync('dist',{recursive:true});require('node:fs').writeFileSync('dist/index.js','module.exports=1')\"",
        },
        devDependencies,
      },
      null,
      2,
    )}\n`,
  );
  git(dir, ["add", "package.json"]);
  git(dir, ["commit", "-m", "satellite"]);
}

test("packSatellite builds a satellite and packs the files its manifest lists", async () => {
  const repo = mkdtempSync(join(tmpdir(), "gwen-stack-"));
  const work = mkdtempSync(join(tmpdir(), "gwen-stack-"));
  const cwd = process.cwd();
  try {
    writeSatelliteRepo(repo, "@gwenjs/stack-fixture-sat", "0.4.2");
    // A relative out: npm pack runs in the satellite directory, not in the current one.
    process.chdir(work);
    const packed = await packSatellite({
      dir: repo,
      url: "http://127.0.0.1:9/",
      version: stamp,
      out: "tarballs",
      cacheDir: join(work, "cache"),
    });
    assert.deepEqual(
      { name: packed.name, version: packed.version },
      { name: "@gwenjs/stack-fixture-sat", version: "0.4.2" },
    );
    const listing = spawnSync("tar", ["-tzf", join(work, "tarballs", packed.file)], {
      encoding: "utf8",
    });
    assert.equal(listing.stdout.includes("package/dist/index.js"), true);
  } finally {
    process.chdir(cwd);
    rmSync(repo, { recursive: true, force: true });
    rmSync(work, { recursive: true, force: true });
  }
});

test("publishSatellites clones each repository, packs it and returns the published versions", async () => {
  const first = mkdtempSync(join(tmpdir(), "gwen-stack-"));
  const second = mkdtempSync(join(tmpdir(), "gwen-stack-"));
  const out = mkdtempSync(join(tmpdir(), "gwen-stack-"));
  /** @type {string[][]} */
  const sent = [];
  try {
    writeSatelliteRepo(first, "@gwenjs/stack-fixture-a", "0.1.0");
    writeSatelliteRepo(second, "@gwenjs/stack-fixture-b", "0.2.0");
    const versions = await publishSatellites({
      url: "http://127.0.0.1:9/",
      npmrc: "unused",
      version: stamp,
      satellites: [
        { repo: first, branch: "main" },
        { repo: second, branch: "main" },
      ],
      out,
      cacheDir: join(out, "cache"),
      publish: ({ tarballs }) => {
        assert.equal(
          tarballs.every((tarball) => existsSync(tarball)),
          true,
        );
        sent.push(tarballs.map((tarball) => tarball.split("/").pop() ?? ""));
      },
    });
    assert.deepEqual(versions, {
      "@gwenjs/stack-fixture-a": "0.1.0",
      "@gwenjs/stack-fixture-b": "0.2.0",
    });
    assert.deepEqual(sent, [
      ["gwenjs-stack-fixture-a-0.1.0.tgz"],
      ["gwenjs-stack-fixture-b-0.2.0.tgz"],
    ]);
  } finally {
    rmSync(first, { recursive: true, force: true });
    rmSync(second, { recursive: true, force: true });
    rmSync(out, { recursive: true, force: true });
  }
});

test("publishSatellites pins a satellite published before it to its own version", async () => {
  await asUser(async ({ dir, cache, npm }) => {
    const [first, second] = [join(dir, "first"), join(dir, "second")];
    mkdirSync(first);
    mkdirSync(second);
    writeSatelliteRepo(first, "@gwenjs/stack-fixture-a", "0.1.0");
    const range = { "@gwenjs/stack-fixture-a": "^0.0.1" };
    writeSatelliteRepo(second, "@gwenjs/stack-fixture-b", "0.2.0", range);
    const manifests = new Map();
    const failure = await publishSatellites({
      url: npm.url,
      npmrc: "unused",
      version: stamp,
      satellites: [
        { repo: first, branch: "main" },
        { repo: second, branch: "main" },
      ],
      out: join(dir, "out"),
      cacheDir: cache,
      // npm.add, not `npm publish`: it would block the loop the registry answers on.
      publish: ({ tarballs }) => {
        for (const file of tarballs) {
          const read = spawnSync("tar", ["-xzOf", file, "package/package.json"]);
          const manifest = JSON.parse(read.stdout.toString("utf8"));
          manifests.set(manifest.name, manifest);
          npm.add(manifest, readFileSync(file), "integration");
        }
      },
    }).then(
      () => "",
      (error) => String(error),
    );
    assert.deepEqual(
      manifests.get("@gwenjs/stack-fixture-b")?.devDependencies,
      { "@gwenjs/stack-fixture-a": "0.1.0" },
      failure,
    );
  });
});

test("publishSatellites stops with STACK:CLONE_FAILED when a repository cannot be cloned", async () => {
  const out = mkdtempSync(join(tmpdir(), "gwen-stack-"));
  try {
    await assert.rejects(
      () =>
        publishSatellites({
          url: "http://127.0.0.1:9/",
          npmrc: "unused",
          version: stamp,
          satellites: [{ repo: join(out, "absent"), branch: "main" }],
          out,
          cacheDir: join(out, "cache"),
          publish: () => {},
        }),
      startsWith("STACK:CLONE_FAILED"),
    );
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

test("publishSatellites logs one STACK:PUBLISHED line per satellite with its version and commit", async () => {
  const repo = mkdtempSync(join(tmpdir(), "gwen-stack-"));
  const out = mkdtempSync(join(tmpdir(), "gwen-stack-"));
  /** @type {string[]} */
  const lines = [];
  try {
    writeSatelliteRepo(repo, "@gwenjs/stack-fixture-c", "0.3.0");
    const sha = git(repo, ["rev-parse", "--short=7", "HEAD"]);
    await publishSatellites({
      url: "http://127.0.0.1:9/",
      npmrc: "unused",
      version: stamp,
      satellites: [{ repo, branch: "main" }],
      out,
      cacheDir: join(out, "cache"),
      publish: () => {},
      log: (line) => lines.push(line),
    });
    assert.deepEqual(lines, [`STACK:PUBLISHED @gwenjs/stack-fixture-c@0.3.0 ${repo}#${sha}`]);
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(out, { recursive: true, force: true });
  }
});

/**
 * @param {string} counterDir
 * @param {string} prefix
 * @returns {number}
 */
function countFiles(counterDir, prefix) {
  return readdirSync(counterDir).filter((name) => name.startsWith(`${prefix}-`)).length;
}

/**
 * @param {string} counterDir
 * @returns {number[]} the pid of each launch, in launch order
 */
function launchPids(counterDir) {
  return readdirSync(counterDir)
    .filter((name) => name.startsWith("launch-"))
    .sort()
    .map((name) => Number(readFileSync(join(counterDir, name), "utf8")));
}

/**
 * @param {number} pid
 * @returns {boolean}
 */
function processIsGone(pid) {
  try {
    process.kill(pid, 0);
    return false;
  } catch {
    return true;
  }
}

/**
 * Start withRegistry against the stand-in. `outcome` is set once the run has ended, so a missing fix fails on an assertion.
 * @param {{ ping?: string, plan?: string, requestTimeoutMs?: number, pingTimeoutMs?: number }} setup
 * @param {(ctx: { url: string, npmrc: string, storage: string }, counterDir: string) => unknown} [fn]
 */
function startStandIn(setup, fn = (ctx) => readFileSync(ctx.npmrc, "utf8")) {
  const counterDir = mkdtempSync(join(tmpdir(), "gwen-stand-in-"));
  const options = {
    command: process.execPath,
    args: ["-e", STAND_IN, setup.ping ?? "serve", counterDir, setup.plan ?? "ok"],
    requestTimeoutMs: setup.requestTimeoutMs,
    pingTimeoutMs: setup.pingTimeoutMs,
  };
  /** @type {{ counterDir: string, outcome?: { value: unknown } | { error: string }, ended?: Promise<void> }} */
  const run = { counterDir };
  run.ended = withRegistry(options, (ctx) => fn(ctx, counterDir)).then(
    (value) => {
      run.outcome = { value };
    },
    (error) => {
      run.outcome = { error: error instanceof Error ? error.message : String(error) };
    },
  );
  return run;
}

/**
 * Wait for an event of the stand-in, or for the end of the run: the assertions of the test then say what is wrong.
 * A wait that fails kills each launch and removes the counters: a later launch exits at once, and an exit is not
 * relaunched. Then it throws the error that names the event, whether the run has ended or not.
 * @param {ReturnType<typeof startStandIn>} run
 * @param {string} name
 * @param {() => boolean} happened
 * @param {{ boundMs?: number, endMs?: number }} [bounds] `boundMs`: how long the event may take (the default of
 * `waitForStandIn`). `endMs`: how long the failed run may take to end, above the 3 s + 2 s + 2 s of the kill of a launch.
 */
async function waitInRun(run, name, happened, { boundMs, endMs = 10_000 } = {}) {
  try {
    await waitForStandIn(name, () => run.outcome !== undefined || happened(), boundMs);
  } catch (error) {
    for (const pid of launchPids(run.counterDir)) {
      try {
        if (pid > 0) process.kill(pid, "SIGKILL");
      } catch {
        // This launch is already gone.
      }
    }
    rmSync(run.counterDir, { recursive: true, force: true });
    const ended = () => run.outcome !== undefined;
    await waitForStandIn("the end of the failed run", ended, endMs).catch(() => {});
    throw error;
  }
}

/** @param {ReturnType<typeof startStandIn>} run */
function endOfRun(run) {
  return waitInRun(run, "the end of the withRegistry run", () => false);
}

/**
 * Wait for the file `<prefix>-<number>` the stand-in writes for a launch or a PUT.
 * @param {ReturnType<typeof startStandIn>} run
 * @param {"launch" | "put"} prefix
 * @param {number} number
 */
function written(run, prefix, number) {
  const happened = () => countFiles(run.counterDir, prefix) >= number;
  return waitInRun(run, `${prefix}-${number}`, happened);
}

/**
 * Run withRegistry against the stand-in and report how it ended.
 * @param {Parameters<typeof startStandIn>[0]} setup
 */
async function runStandIn(setup) {
  const run = startStandIn(setup);
  await endOfRun(run);
  return run;
}

/**
 * Drive the time `withRegistry` reads in this process, for one test (`t.mock` restores it):
 * the signal of a per-try limit is aborted by `endTry`, never by time, and `asked` keeps the limits asked for;
 * the clock of the ping wait moves by `passPingTime` only.
 * The 1000 ms signal of one ping and the clock of the kill of a launch stay real.
 * @param {import("node:test").TestContext} t
 */
function testClock(t) {
  const realTimeout = AbortSignal.timeout.bind(AbortSignal);
  const realNow = Date.now.bind(Date);
  let pingNow = realNow();
  /** @type {number[]} */
  const asked = [];
  /** @type {AbortController[]} */
  const tries = [];
  t.mock.method(AbortSignal, "timeout", (ms) => {
    if (ms === 1000) return realTimeout(ms);
    const controller = new AbortController();
    asked.push(ms);
    tries.push(controller);
    return controller.signal;
  });
  let pingReads = 0;
  t.mock.method(Date, "now", () => {
    if (!new Error().stack?.includes("at waitForPing ")) return realNow();
    pingReads += 1;
    return pingNow;
  });
  return {
    asked,
    /** How often the ping wait read this clock: 0 means that it runs on real time again. */
    pingReads: () => pingReads,
    /** @param {number} number */
    endTry(number) {
      tries[number - 1]?.abort(new DOMException("the limit of the try", "TimeoutError"));
    },
    /** @param {number} ms */
    passPingTime(ms) {
      pingNow += ms;
    },
  };
}

/**
 * @param {{ outcome: { value: unknown } | { error: string } }} run
 * @returns {string}
 */
function firstLineOfError(run) {
  return "error" in run.outcome ? (run.outcome.error.split("\n")[0] ?? "") : "no error";
}

/**
 * Connect to the stand-in as soon as it listens. A bare connection changes nothing in any mode.
 * @param {number} port
 * @returns {Promise<import("node:net").Socket>}
 */
async function connectWhenListening(port) {
  for (let tries = 0; ; tries += 1) {
    /** @type {import("node:net").Socket | undefined} */
    const socket = await new Promise((resolve) => {
      const attempt = createConnection({ port, host: "127.0.0.1" });
      attempt.once("connect", () => resolve(attempt));
      attempt.once("error", () => resolve(undefined));
    });
    if (socket) return socket;
    if (tries > 400) throw new Error(`nothing listened on ${port}`);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

test("pingOutcome retries a reset and still reports a persistent one", async () => {
  /**
   * @param {string[]} codes
   * @returns {{ connect: () => import("node:events").EventEmitter, calls: () => number }}
   */
  const scripted = (codes) => {
    let calls = 0;
    return {
      calls: () => calls,
      connect: () => {
        const code = codes[Math.min(calls, codes.length - 1)];
        calls += 1;
        const socket = new EventEmitter();
        socket.destroy = () => {};
        queueMicrotask(() => {
          if (code === "CONNECTED") socket.emit("connect");
          else socket.emit("error", Object.assign(new Error(code), { code }));
        });
        return socket;
      },
    };
  };
  const url = "http://127.0.0.1:9/";
  const refusedAfterReset = scripted(["ECONNRESET", "ECONNREFUSED"]);
  const persistent = scripted(["ECONNRESET"]);
  const connected = scripted(["CONNECTED", "ECONNRESET"]);
  const resetThenConnected = scripted(["ECONNRESET", "CONNECTED"]);
  assert.deepEqual(
    {
      refusedAfterReset: [
        await pingOutcome(url, { connect: refusedAfterReset.connect }),
        refusedAfterReset.calls(),
      ],
      persistent: [await pingOutcome(url, { connect: persistent.connect }), persistent.calls()],
      connected: [await pingOutcome(url, { connect: connected.connect }), connected.calls()],
      resetThenConnected: [
        await pingOutcome(url, { connect: resetThenConnected.connect }),
        resetThenConnected.calls(),
      ],
    },
    {
      refusedAfterReset: ["ECONNREFUSED", 2],
      persistent: ["ECONNRESET", 3],
      connected: ["CONNECTED", 1],
      resetThenConnected: ["CONNECTED", 2],
    },
  );
});

/**
 * A reset, then a stalled PUT whose limit ends once the stand-in has counted it, then a try that is never cut.
 * @param {import("node:test").TestContext} t
 * @param {string} plan
 */
async function registersAfterResetAndStall(t, plan) {
  const clock = testClock(t);
  const run = startStandIn({ plan, requestTimeoutMs: 300 });
  try {
    await written(run, "put", 2);
    clock.endTry(2);
    await endOfRun(run);
    const npmrc =
      "value" in run.outcome
        ? String(run.outcome.value).replace(/:\d+\//, ":PORT/")
        : run.outcome.error;
    assert.deepEqual(
      { npmrc, puts: countFiles(run.counterDir, "put"), asked: clock.asked },
      { npmrc: "//127.0.0.1:PORT/:_authToken=tok\n", puts: 3, asked: [300, 300, 300] },
    );
  } finally {
    rmSync(run.counterDir, { recursive: true, force: true });
  }
}

test("withRegistry registers again after a reset and after a stalled PUT", (t) =>
  registersAfterResetAndStall(t, "reset,stall,ok"));

test("withRegistry gets its token when the third answer is later than the asked limit", (t) =>
  registersAfterResetAndStall(t, "reset,stall,late"));

test("withRegistry counts a PUT the stand-in reads only after the per-try limit", async (t) => {
  // Try 2 blocks the stand-in until the release file: try 3 is written, then aborted, while it reads nothing.
  const clock = testClock(t);
  let sent = 0;
  const onBodySent = ({ request }) => {
    if (request.method === "PUT") sent += 1;
  };
  subscribe("undici:request:bodySent", onBodySent);
  const run = startStandIn({ plan: "stall,hold,stall", requestTimeoutMs: 300 });
  try {
    await written(run, "put", 1);
    clock.endTry(1);
    await written(run, "put", 2);
    clock.endTry(2);
    await waitInRun(run, "the body of the third PUT", () => sent >= 3);
    const putsWhileBlocked = countFiles(run.counterDir, "put");
    clock.endTry(3);
    // At once: the teardown of the run gives the stand-in 3 s after SIGTERM.
    writeFileSync(join(run.counterDir, "release"), "");
    await endOfRun(run);
    assert.deepEqual(
      {
        message: firstLineOfError(run),
        putsWhileBlocked,
        puts: countFiles(run.counterDir, "put"),
        asked: clock.asked,
      },
      {
        message: "STACK:REGISTRY_AUTH: TIMEOUT after 3 attempts",
        putsWhileBlocked: 2,
        puts: 3,
        asked: [300, 300, 300],
      },
    );
  } finally {
    unsubscribe("undici:request:bodySent", onBodySent);
    rmSync(run.counterDir, { recursive: true, force: true });
  }
});

/**
 * The folder of a stand-in started by hand: its config.json names a free port.
 * @returns {Promise<{ dir: string, counterDir: string, port: number }>}
 */
async function standInFolder() {
  const dir = mkdtempSync(join(tmpdir(), "gwen-stand-in-exit-"));
  const counterDir = join(dir, "counters");
  mkdirSync(counterDir);
  const port = await new Promise((resolve, reject) => {
    const probe = createNetServer();
    probe.on("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      probe.close(() => resolve(address && typeof address === "object" ? address.port : 0));
    });
  });
  writeFileSync(join(dir, "config.json"), JSON.stringify({ listen: `127.0.0.1:${port}` }));
  return { dir, counterDir, port };
}

const putRequest =
  "PUT /-/user/org.couchdb.user:x HTTP/1.1\r\nhost: x\r\ncontent-length: 2\r\n\r\n{}";

test("a wait for a stand-in event that never comes fails with the name of the event", async () => {
  await assert.rejects(
    waitForStandIn("put-3", () => false, 50),
    { message: "waited 50 ms for put-3" },
  );
  // The stand-in waits too, blocked on a release file that nobody writes: it must exit and name the file.
  const { dir, counterDir, port } = await standInFolder();
  const child = spawn(process.execPath, ["-e", STAND_IN, "serve", counterDir, "hold", "100"], {
    cwd: dir,
    stdio: ["ignore", "ignore", "pipe"],
  });
  let stderr = "";
  let code;
  child.stderr.on("data", (chunk) => (stderr += chunk));
  child.once("close", (exitCode) => (code = exitCode));
  /** @type {import("node:net").Socket | undefined} */
  let socket;
  try {
    socket = await connectWhenListening(port);
    socket.on("error", () => {});
    socket.write(putRequest);
    await waitForStandIn("the exit of the stand-in", () => code !== undefined);
    assert.deepEqual(
      { code, stderr },
      { code: 1, stderr: `stand-in waited 100 ms for ${join(counterDir, "release")}\n` },
    );
  } finally {
    socket?.destroy();
    child.kill("SIGKILL");
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a failed wait names its event even when the run does not end", async () => {
  // A callback that does not return holds withRegistry open after its stand-in was killed.
  let release;
  const run = startStandIn({}, () => new Promise((resolve) => (release = resolve)));
  let named = "no error yet";
  let waiting;
  try {
    await waitForStandIn("the callback of the run", () => release !== undefined);
    waiting = waitInRun(run, "put-9", () => false, { boundMs: 50, endMs: 100 }).catch((error) => {
      named = error.message;
    });
    await waitForStandIn("the named error", () => named !== "no error yet", 5000).catch(() => {});
    assert.equal(named, "waited 50 ms for put-9");
  } finally {
    release?.();
    await run.ended;
    await waiting;
    rmSync(run.counterDir, { recursive: true, force: true });
  }
});

test(
  "the stand-in exits cleanly on SIGTERM in every listening mode",
  { timeout: 30000 },
  async () => {
    // [ping mode, put plan, request written just before SIGTERM]. A refusing stand-in exits by itself once its
    // listener is closed, so its ping is written and SIGTERM follows at once: a signal sent after the ping answer
    // would race that own exit.
    const pingRequest = "GET /-/ping HTTP/1.1\r\nhost: x\r\n\r\n";
    /** @type {[string, string, string][]} */
    const modes = [
      ["serve", "ok", ""],
      ["serve", "ok", pingRequest],
      ["refuse", "ok", pingRequest],
      ["refuse-hold", "ok", pingRequest],
      ["serve", "stall", putRequest],
    ];
    /** @type {string[]} */
    const seen = [];
    /** @type {string[]} */
    const expected = [];
    for (const [mode, plan, request] of modes) {
      const { dir, counterDir, port } = await standInFolder();
      const child = spawn(process.execPath, ["-e", STAND_IN, mode, counterDir, plan], {
        cwd: dir,
        stdio: "ignore",
      });
      /** @type {Promise<{ code: number | null, signal: string | null }>} */
      const exited = new Promise((resolve) => {
        child.once("exit", (code, signal) => resolve({ code, signal }));
      });
      /** @type {import("node:net").Socket | undefined} */
      let socket;
      try {
        socket = await connectWhenListening(port);
        socket.on("error", () => {});
        if (request) socket.write(request);
        if (request === putRequest) {
          await waitForStandIn("put-1", () => countFiles(counterDir, "put") >= 1);
        }
        child.kill("SIGTERM");
        const end = await exited;
        const name = `${mode}/${plan}/${request.split(" ")[0] || "connect"}`;
        seen.push(`${name}: code ${end.code} signal ${end.signal}`);
        expected.push(`${name}: code 0 signal null`);
      } finally {
        socket?.destroy();
        child.kill("SIGKILL");
        rmSync(dir, { recursive: true, force: true });
      }
    }
    assert.deepEqual(seen, expected);
  },
);

test("withRegistry names the attempts and does not retry a refusal or a 401", async () => {
  // The `stall` row keeps the real per-try limit: how many of its PUTs the stand-in reads depends on the machine.
  /** @type {[string, { ping?: string, plan?: string, requestTimeoutMs?: number }, string, number?][]} */
  const table = [
    ["refused", { ping: "refuse" }, "STACK:REGISTRY_AUTH: ECONNREFUSED after 1 attempts", 0],
    ["401", { plan: "401" }, "STACK:REGISTRY_AUTH: 401 after 1 attempts", 1],
    ["503", { plan: "503" }, "STACK:REGISTRY_AUTH: 503 after 1 attempts", 1],
    ["reset", { plan: "reset" }, "STACK:REGISTRY_AUTH: ECONNRESET after 3 attempts", 3],
    [
      "stall",
      { plan: "stall", requestTimeoutMs: 300 },
      "STACK:REGISTRY_AUTH: TIMEOUT after 3 attempts",
    ],
  ];
  /** @type {Record<string, (string | number)[]>} */
  const seen = {};
  /** @type {Record<string, (string | number)[]>} */
  const expected = {};
  for (const [name, setup, message, puts] of table) {
    const run = await runStandIn(setup);
    try {
      const count = puts === undefined ? [] : [countFiles(run.counterDir, "put")];
      seen[name] = [firstLineOfError(run), ...count];
      expected[name] = puts === undefined ? [message] : [message, puts];
    } finally {
      rmSync(run.counterDir, { recursive: true, force: true });
    }
  }
  assert.deepEqual(seen, expected);
});

test("withRegistry reports one refused attempt when the refusing registry holds its close after the ping answer", async () => {
  const run = await runStandIn({ ping: "refuse-hold" });
  try {
    assert.deepEqual(
      { message: firstLineOfError(run), puts: countFiles(run.counterDir, "put") },
      { message: "STACK:REGISTRY_AUTH: ECONNREFUSED after 1 attempts", puts: 0 },
    );
  } finally {
    rmSync(run.counterDir, { recursive: true, force: true });
  }
});

test("withRegistry relaunches the registry once after a ping timeout", async (t) => {
  // The time of a ping wait passes only once its launch has written its file and hangs: a launch that serves is never cut.
  const clock = testClock(t);
  const launchAll = async (ping, hangs, fn) => {
    const run = startStandIn({ ping, pingTimeoutMs: 800 }, fn);
    for (const launch of hangs) {
      await written(run, "launch", launch);
      clock.passPingTime(800);
    }
    await endOfRun(run);
    return run;
  };
  // First launch never listens: the ping times out, the group is killed, the second launch serves.
  const relaunched = await launchAll("hang-first", [1], (ctx, counterDir) => ({
    npmrc: readFileSync(ctx.npmrc, "utf8"),
    port: new URL(ctx.url).port,
    launchesGoneInCallback: launchPids(counterDir).map(processIsGone),
    storage: ctx.storage,
  }));
  // Both launches hang: exactly two launches, then STACK:REGISTRY_TIMEOUT, and no process is left.
  const hung = await launchAll("hang-always", [1, 2]);
  // The registry dies: STACK:REGISTRY_EXIT is never relaunched.
  const exited = await launchAll("exit", []);
  try {
    const value = "value" in relaunched.outcome ? relaunched.outcome.value : undefined;
    assert.deepEqual(
      {
        drivenPingWait: clock.pingReads() > 0,
        relaunched:
          value && typeof value === "object" && "npmrc" in value
            ? [
                value.npmrc === `//127.0.0.1:${value.port}/:_authToken=tok\n`,
                value.launchesGoneInCallback,
                existsSync(String(value.storage)),
                launchPids(relaunched.counterDir).map(processIsGone),
              ]
            : relaunched.outcome,
        hung: [
          firstLineOfError(hung).startsWith("STACK:REGISTRY_TIMEOUT"),
          launchPids(hung.counterDir).map(processIsGone),
        ],
        exited: [
          firstLineOfError(exited).startsWith("STACK:REGISTRY_EXIT"),
          launchPids(exited.counterDir).length,
        ],
      },
      {
        drivenPingWait: true,
        // [npmrc of the second launch, gone seen from the callback, storage removed, gone after the teardown]
        relaunched: [true, [true, false], false, [true, true]],
        hung: [true, [true, true]],
        exited: [true, 1],
      },
    );
  } finally {
    for (const run of [relaunched, hung, exited]) {
      rmSync(run.counterDir, { recursive: true, force: true });
    }
  }
});

// The cache of a run: real pnpm, withRegistry and installSatellite, a mini registry in place of Verdaccio.
const miniStack = {
  command: process.execPath,
  args: [join(repoRoot, "scripts/fixtures/stack-mini-registry.mjs")],
};
const writeCacheDir = `node -e "require('node:fs').writeFileSync('cache.txt', process.env.npm_config_cache_dir || '')"`;

/** Publishes `@gwenjs/x@0.1.2`, which exports `body`, into the registry of the run. */
function publishX(dir, { url, npmrc }, body) {
  const manifest = { name: "@gwenjs/x", version: "0.1.2" };
  publishTarballs({ url, npmrc, tarballs: [packTarball(dir, `x-${body}.tgz`, manifest, body)] });
}

/** Publishes `left`, a package that is not ours, into the npm registry of the test. */
function publishLeft(npm, dir, version) {
  const manifest = { name: "left", version };
  npm.add(manifest, readFileSync(packTarball(dir, `left-${version}.tgz`, manifest)));
}

/** A plain install by the user on the port of the run leaves "old" in their cache; "new" follows. */
async function plantOldAnswer(dir, ctx) {
  publishX(dir, ctx, "old");
  const project = writeProject(join(dir, "plant"), { "@gwenjs/x": "0.1.2" });
  writeFileSync(join(project, ".npmrc"), `@gwenjs:registry=${ctx.url}\n`);
  const env = { ...process.env, CI: "1" };
  const result = await run("pnpm", ["install"], { cwd: project, env });
  assert.equal(result.status, 0, result.output);
  publishX(dir, ctx, "new");
}

/** installSatellite with what the run gives; the satellite declares any @gwenjs range. */
function installInRun(ctx, dir, options = {}) {
  const { url, cacheDir } = ctx;
  return installSatellite({ dir, url, cacheDir, version: "0.1.2", ...options });
}

test("a run installs what it published when the cache holds an old answer for its port", async () => {
  await asUser(async ({ dir }) => {
    await withRegistry(miniStack, async (ctx) => {
      await plantOldAnswer(dir, ctx);
      const satellite = writeProject(join(dir, "satellite"), { "@gwenjs/x": "*" });
      await installInRun(ctx, satellite);
      assert.equal(installed(satellite, "@gwenjs/x"), "new");
    });
  });
});

test("a run leaves nothing in the metadata cache of the user", async () => {
  await asUser(async ({ dir, cache }) => {
    const out = join(dir, "stack");
    mkdirSync(join(out, "tarballs"), { recursive: true });
    packTarball(join(out, "tarballs"), "x.tgz", { name: "@gwenjs/x", version: stamp });
    const manifest = { version: stamp, packages: [{ name: "@gwenjs/x", file: "x.tgz" }] };
    writeFileSync(join(out, "stack-manifest.json"), JSON.stringify(manifest));
    const published = join(dir, "published");
    mkdirSync(published);
    writeSatelliteRepo(published, "@gwenjs/stack-fixture-sat", "0.4.2");
    const dependencies = { "@gwenjs/x": "*", "@gwenjs/stack-fixture-sat": "*" };
    const satellite = writeProject(join(dir, "satellite"), dependencies);
    const args = [registryScript, "run", "--out", out, "--satellite", satellite];
    args.push("--publish", published, "--publish-branch", "main", "--cmd", writeCacheDir);
    const env = { ...process.env, GWEN_STACK_VERDACCIO: verdaccioStandIn(dir).bin };
    const result = await run(process.execPath, args, { env });
    assert.equal(result.status, 0, result.output);
    const port = /STACK:REGISTRY_URL http:\/\/127\.0\.0\.1:(\d+)/.exec(result.output)?.[1];
    assert.ok(port, result.output);
    assert.equal(cachedPorts(cache).includes(port), false, "the user cache holds the run's port");
    const cacheDir = readFileSync(join(satellite, "cache.txt"), "utf8");
    assert.notEqual(cacheDir, "");
    assert.equal(existsSync(cacheDir), false);
  });
});

test("a failing run leaves nothing in the metadata cache of the user", async () => {
  await asUser(async ({ dir, cache }) => {
    const satellite = writeProject(join(dir, "satellite"), { "@gwenjs/x": "*" });
    let port = "";
    let cacheDir;
    await assert.rejects(
      withRegistry(miniStack, async (ctx) => {
        port = new URL(ctx.url).port;
        cacheDir = ctx.cacheDir;
        publishX(dir, ctx, "x");
        await installInRun(ctx, satellite, { command: 'node -e "process.exit(3)"' });
      }),
      startsWith("STACK:SATELLITE_FAILED"),
    );
    assert.equal(cachedPorts(cache).includes(port), false, "the user cache holds the run's port");
    assert.equal(typeof cacheDir, "string");
    assert.equal(existsSync(cacheDir), false);
  });
});

test("two runs at the same time do not see each other's packages", async () => {
  await asUser(async ({ dir }) => {
    // allSettled: the environment of the user is restored only once both runs have ended.
    const runs = await Promise.allSettled(
      ["first", "second"].map((body) =>
        withRegistry(miniStack, async (ctx) => {
          const work = mkdtempSync(join(dir, `${body}-`));
          publishX(work, ctx, body);
          const satellite = writeProject(join(work, "satellite"), { "@gwenjs/x": "*" });
          await installInRun(ctx, satellite);
          assert.equal(typeof ctx.cacheDir, "string");
          assert.deepEqual(cachedPorts(ctx.cacheDir), [new URL(ctx.url).port]);
          return installed(satellite, "@gwenjs/x");
        }),
      ),
    );
    assert.deepEqual(
      runs.map((settled) => settled.value ?? settled.reason.message),
      ["first", "second"],
    );
  });
});

test("a second run does not download the npm packages again", async () => {
  await asUser(async ({ dir, npm }) => {
    publishLeft(npm, dir, "1.0.0");
    const runIn = (name) =>
      withRegistry(miniStack, async (ctx) => {
        publishX(dir, ctx, "x");
        const dependencies = { "@gwenjs/x": "*", left: "1.0.0" };
        await installInRun(ctx, writeProject(join(dir, name), dependencies));
        const requests = npm.requests.splice(0);
        return {
          metadata: requests.includes("left"),
          tarball: requests.includes("left/-/left-1.0.0.tgz"),
        };
      });
    assert.deepEqual(
      { first: await runIn("first"), second: await runIn("second") },
      { first: { metadata: true, tarball: true }, second: { metadata: true, tarball: false } },
    );
  });
});

test("the launch of the registry keeps the environment of the caller", async () => {
  await asUser(async ({ dir }) => {
    const callers = join(dir, "callers-cache");
    process.env.npm_config_cache_dir = callers;
    const standIn = verdaccioStandIn(dir);
    const satellite = writeProject(join(dir, "satellite"));
    await withRegistry({ bin: standIn.bin }, async (ctx) => {
      await installInRun(ctx, satellite, { command: writeCacheDir });
      const ofCommand = readFileSync(join(satellite, "cache.txt"), "utf8");
      assert.equal(JSON.parse(readFileSync(standIn.report, "utf8")).cacheDir, callers);
      assert.notEqual(ofCommand, callers);
      assert.equal(ofCommand, ctx.cacheDir);
    });
  });
});

test("a satellite folder used twice gets the package of the second run", async () => {
  await asUser(async ({ dir, npm }) => {
    const dependencies = { "@gwenjs/x": "*", left: "^1.0.0" };
    const satellite = writeProject(join(dir, "satellite"), dependencies);
    const runWith = (body) =>
      withRegistry(miniStack, async (ctx) => {
        publishX(dir, ctx, body);
        await installInRun(ctx, satellite);
        return installed(satellite, "@gwenjs/x");
      });
    publishLeft(npm, dir, "1.0.0");
    assert.equal(await runWith("old"), "old");
    publishLeft(npm, dir, "1.1.0");
    assert.equal(await runWith("new"), "new");
    const lock = readFileSync(join(satellite, "pnpm-lock.yaml"), "utf8");
    assert.deepEqual([...new Set(lock.match(/left@1\.\d\.0/g))], ["left@1.0.0"]);

    // A later run can get the port of an earlier one, and pnpm then keeps node_modules.
    const reused = writeProject(join(dir, "reused"), { "@gwenjs/x": "*" });
    // Packed once: the same body is the same tarball, so the store already has it the second time.
    const manifest = { name: "@gwenjs/x", version: "0.1.2" };
    const tarball = (body) => readFileSync(packTarball(dir, `${body}.tgz`, manifest, body));
    const tarballs = { old: tarball("old"), new: tarball("new") };
    const onSamePort = async (body) => {
      npm.add(manifest, tarballs[body]);
      const cacheDir = mkdtempSync(join(dir, "cache-"));
      await installInRun({ url: npm.url, cacheDir }, reused);
      return installed(reused, "@gwenjs/x");
    };
    assert.equal(await onSamePort("old"), "old");
    assert.equal(await onSamePort("new"), "new");
    // Its tarball is in the store by now: pnpm would keep the folder it finds.
    assert.equal(await onSamePort("old"), "old", "the folder of the last run is still there");
    rmSync(join(reused, "pnpm-lock.yaml"));
    assert.equal(await onSamePort("new"), "new", "node_modules has a lockfile of its own");
    // The same tarball again: the folder is still whole.
    assert.equal(await onSamePort("new"), "new");
  });
});

test("a command of the satellite that installs uses the cache of the run", async () => {
  await asUser(async ({ dir }) => {
    const satellite = writeProject(join(dir, "satellite"));
    await withRegistry(miniStack, async (ctx) => {
      await plantOldAnswer(dir, ctx);
      await installInRun(ctx, satellite, { command: "pnpm add @gwenjs/x@0.1.2" });
      assert.equal(installed(satellite, "@gwenjs/x"), "new");
    });
  });
});

test("installSatellite refuses to install without a cache folder", async () => {
  await asUser(async ({ dir }) => {
    const satellite = writeProject(join(dir, "satellite"));
    for (const cacheDir of [undefined, ""]) {
      const url = "http://127.0.0.1:9/";
      await assert.rejects(
        installSatellite({ dir: satellite, url, version: stamp, cacheDir }),
        startsWith("STACK:NO_CACHE_DIR"),
      );
    }
    assert.equal(existsSync(join(satellite, ".npmrc")), false);
  });
});
