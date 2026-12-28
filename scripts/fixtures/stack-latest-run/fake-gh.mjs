// The gh of scripts/stack-latest-run.test.mjs. A list of runs is OLD; a question by head_sha is the truth.
import { appendFileSync, readFileSync } from "node:fs";

const args = process.argv.slice(2);
const state = JSON.parse(readFileSync(process.env.FAKE_GH_STATE ?? "", "utf8"));
const old = JSON.parse(readFileSync(new URL("old-runs.json", import.meta.url), "utf8"));
appendFileSync(state.log, `${args.join(" ")}\n`);

/** @param {string} text @param {number} code */
function stop(text, code) {
  process.stderr.write(`${text}\n`);
  process.exit(code);
}

/** @param {unknown} value */
function print(value) {
  process.stdout.write(`${JSON.stringify(value)}\n`);
}

if (state.fail) stop(state.fail, 1);
const [command, endpoint = ""] = args;
const { pathname, searchParams } = new URL(endpoint, "https://api.github.com/");
const route = pathname.replace("/repos/gwenjs/gwen/", "");
const artifacts = /^actions\/runs\/(\d+)\/artifacts$/.exec(route);
const suites = /^commits\/([0-9a-f]{40})\/check-suites$/.exec(route);
const sha = searchParams.get("head_sha");

if (command === "run" && endpoint === "list") {
  print(old.workflow_runs[0].id);
} else if (command !== "api") {
  stop(`fake gh: unexpected call ${args.join(" ")}`, 2);
} else if (route === "actions/workflows/ci.yml/runs" && sha === null) {
  print(old);
} else if (route === "actions/workflows/ci.yml/runs" && searchParams.get("event") === "push") {
  // One entry per question, the last one repeats.
  const answers = state.runs[sha] ?? [[]];
  const asked = readFileSync(state.log, "utf8").split(`head_sha=${sha}&`).length - 1;
  const runs = answers[Math.min(asked, answers.length) - 1];
  print({ total_count: runs.length, workflow_runs: runs });
} else if (artifacts) {
  const found = state.artifacts[artifacts[1]] ?? [];
  // The count that the old lookup asked with --jq.
  print(args.includes("--jq") ? found.filter((a) => !a.expired).length : { artifacts: found });
} else if (suites) {
  const slugs = state.suites[suites[1]] ?? [];
  print({ check_suites: slugs.map((slug) => ({ app: { slug } })) });
} else {
  stop(`fake gh: unexpected call ${args.join(" ")}`, 2);
}
