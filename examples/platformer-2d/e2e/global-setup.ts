import { spawn, type ChildProcess } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SERVER_URL = "http://127.0.0.1:4180/";
const DEV_SERVER_URL = "http://127.0.0.1:4181/";

/** Poll until the server answers, the child exits, or 100 attempts pass. Never throws. */
async function waitForServer(child: ChildProcess, url: string): Promise<boolean> {
  let exited = child.exitCode !== null;
  child.on("exit", () => {
    exited = true;
  });
  child.on("error", () => {
    exited = true;
  });
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (exited || child.exitCode !== null) return false;
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1_000) });
      if (response.ok && child.exitCode === null) return true;
    } catch {
      // The server is not listening yet.
    }
    await new Promise((resolve) => {
      setTimeout(resolve, 200);
    });
  }
  return false;
}

/** Start `run.mjs <command>` of the harness on `port`. */
function startHarness(command: "preview" | "dev", port: string): ChildProcess {
  const exampleDir = path.dirname(fileURLToPath(import.meta.url));
  return spawn(
    process.execPath,
    [path.resolve(exampleDir, "../../_harness/run.mjs"), "platformer-2d", command],
    {
      cwd: path.resolve(exampleDir, ".."),
      stdio: ["ignore", "ignore", "inherit"],
      env: { ...process.env, PORT: port },
    },
  );
}

export default async function globalSetup(): Promise<() => void> {
  const preview = startHarness("preview", "4180");
  const dev = startHarness("dev", "4181");
  const [reachable, devReachable] = await Promise.all([
    waitForServer(preview, SERVER_URL),
    waitForServer(dev, DEV_SERVER_URL),
  ]);
  process.env["GWEN_EXAMPLE_SERVER"] = JSON.stringify({ reachable, url: SERVER_URL });
  process.env["GWEN_EXAMPLE_DEV_SERVER"] = JSON.stringify({
    reachable: devReachable,
    url: DEV_SERVER_URL,
  });
  return () => {
    preview.kill();
    dev.kill();
  };
}
