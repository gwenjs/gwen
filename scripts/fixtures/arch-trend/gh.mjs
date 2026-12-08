import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.env.ARCH_TREND_GH;
const argv = process.argv.slice(2);

function bad() {
  process.stderr.write("unexpected argv\n");
  process.exit(1);
}

if (root === undefined || root === "") bad();

const repo = readFileSync(join(root, "repo"), "utf8").trim();
appendFileSync(join(root, "calls"), `${JSON.stringify(argv)}\n`);

function finish() {
  if (!existsSync(join(root, "exit"))) return;
  const code = Number(readFileSync(join(root, "exit"), "utf8"));
  if (code === 0) return;
  const stderr = existsSync(join(root, "stderr")) ? readFileSync(join(root, "stderr"), "utf8") : "";
  process.stderr.write(stderr);
  process.exit(code);
}

const search = /^merged:\d{4}-\d{2}-\d{2}\.\.\d{4}-\d{2}-\d{2}$/;
const list =
  argv.length === 12 &&
  argv[0] === "pr" &&
  argv[1] === "list" &&
  argv[2] === "--state" &&
  argv[3] === "merged" &&
  argv[4] === "--base" &&
  argv[5] !== undefined &&
  argv[5] !== "" &&
  !argv[5].startsWith("-") &&
  argv[6] === "--search" &&
  search.test(argv[7] ?? "") &&
  argv[8] === "--limit" &&
  argv[9] === "1000" &&
  argv[10] === "--json" &&
  argv[11] === "number,mergedAt,baseRefName,body,changedFiles";

const jq = ".[].filename";
let url = "";
let paginate = false;
let files = false;
if (argv[0] === "api" && argv.at(-2) === "--jq" && argv.at(-1) === jq) {
  if (argv.length === 5 && argv[1] === "--paginate") {
    paginate = true;
    url = argv[2] ?? "";
    files = true;
  } else if (argv.length === 4) {
    url = argv[1] ?? "";
    files = true;
  }
}

function emit(text) {
  if (text === "") process.exit(0);
  process.stdout.write(text, () => process.exit(0));
}

if (list) {
  finish();
  emit(readFileSync(join(root, "list.stdout"), "utf8"));
} else if (!files) {
  bad();
} else {
  const prefix = `repos/${repo}/pulls/`;
  if (!url.startsWith(prefix) || !url.endsWith("/files")) bad();
  const number = url.slice(prefix.length, url.length - "/files".length);
  if (!/^\d+$/.test(number)) bad();
  finish();
  const text = readFileSync(join(root, "files", number), "utf8");
  const lines = text.split("\n");
  const names = lines[lines.length - 1] === "" ? lines.slice(0, -1) : lines;
  const shown = paginate ? names : names.slice(0, 100);
  emit(shown.length === 0 ? "" : `${shown.join("\n")}\n`);
}
