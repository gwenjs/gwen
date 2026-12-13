#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
const BASELINE = "architecture/baseline.json";
const MAP = "architecture/map.json";
const EXCEPTION = "arch-exception";
const MAP_LABEL = "arch-map-approved";
function git(args) {
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key.startsWith("GIT_")) delete env[key];
  return spawnSync("git", args, { encoding: "utf8", env, maxBuffer: 10 * 1024 * 1024 });
}
function showAt(rev, rel) {
  const result = git(["show", `${rev}:${rel}`]);
  if (result.status === 0) return { kind: "text", text: result.stdout };
  if (
    /exists on disk, but not in|does not exist in|path .* does not exist/i.test(result.stderr ?? "")
  )
    return { kind: "absent" };
  return { kind: "fail" };
}
function readHead(rel) {
  try {
    return { kind: "text", text: readFileSync(rel, "utf8") };
  } catch {
    return { kind: "fail" };
  }
}
function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
function parseBaseline(text) {
  const parsed = parseJson(text);
  if (typeof parsed !== "object" || parsed === null || !Array.isArray(parsed.entries)) return null;
  for (const entry of parsed.entries) {
    if (typeof entry !== "object" || entry === null) return null;
    if (typeof entry.rule !== "string" || typeof entry.file !== "string") return null;
    if (typeof entry.to !== "string" || typeof entry.from !== "string") return null;
    if (typeof entry.count !== "number" || !Number.isInteger(entry.count)) return null;
  }
  return parsed.entries;
}
function parseMap(text) {
  const parsed = parseJson(text);
  if (typeof parsed !== "object" || parsed === null) return null;
  if (!Array.isArray(parsed.units) || !Array.isArray(parsed.rules)) return null;
  return { units: parsed.units, rules: parsed.rules };
}
function groups(entries) {
  const map = new Map();
  for (const entry of entries) {
    const key = `${entry.rule}\0${entry.from}\0${entry.to}`;
    const list = map.get(key) ?? [];
    list.push(entry);
    map.set(key, list);
  }
  return map;
}
function sum(entries) {
  let total = 0;
  for (const entry of entries) total += entry.count;
  return total;
}
export function shrunk(baseEntries, headEntries) {
  const baseGroups = groups(baseEntries ?? []);
  const headGroups = groups(headEntries ?? []);
  const out = [];
  for (const [key, baseList] of baseGroups) {
    if (sum(headGroups.get(key) ?? []) >= sum(baseList)) continue;
    const [rule, from, to] = key.split("\0");
    out.push({ rule, from, to });
  }
  return out;
}
export function removed(baseEntries, headEntries) {
  const keys = new Set(
    shrunk(baseEntries, headEntries).map((group) => `${group.rule}\0${group.from}\0${group.to}`),
  );
  const headById = new Map();
  for (const entry of headEntries ?? [])
    headById.set(`${entry.rule}\0${entry.file}\0${entry.to}`, entry);
  const out = [];
  for (const entry of baseEntries ?? []) {
    if (!keys.has(`${entry.rule}\0${entry.from}\0${entry.to}`)) continue;
    const head = headById.get(`${entry.rule}\0${entry.file}\0${entry.to}`);
    if (!head || head.count < entry.count) out.push(entry);
  }
  return out;
}
function addedEntries(baseEntries, headEntries) {
  const baseGroups = groups(baseEntries);
  const added = [];
  for (const [key, headList] of groups(headEntries)) {
    const baseList = baseGroups.get(key) ?? [];
    if (sum(headList) <= sum(baseList)) continue;
    const known = new Map();
    for (const entry of baseList) known.set(`${entry.rule}\0${entry.file}\0${entry.to}`, entry);
    for (const entry of headList) {
      const prev = known.get(`${entry.rule}\0${entry.file}\0${entry.to}`);
      if (!prev || entry.count > prev.count) added.push(entry);
    }
  }
  return added;
}
function pairMap(map, mode) {
  const out = new Map();
  for (const rule of map.rules) {
    if (rule.kind !== "edge" && rule.kind !== "names") continue;
    if (mode === "open" && (rule.kind !== "edge" || rule.scope === "test")) continue;
    if (typeof rule.from !== "string" || typeof rule.id !== "string" || !Array.isArray(rule.allow))
      continue;
    for (const to of rule.allow) {
      if (typeof to !== "string") continue;
      out.set(`${rule.kind}\0${rule.id}\0${rule.from}\0${to}`, { rule, to });
    }
  }
  return out;
}
function mapChanges(baseMap, headMap) {
  const changes = [];
  const headById = new Map();
  for (const rule of headMap.rules) if (typeof rule.id === "string") headById.set(rule.id, rule);
  for (const rule of baseMap.rules) {
    if (typeof rule.id !== "string") continue;
    const next = headById.get(rule.id);
    const sig = (item) => {
      const from = Object.hasOwn(item, "from") ? `1${item.from}` : "0";
      // Fields that decide what a rule allows, besides `from`: a change of one is a loosening.
      const body = [item.layers, item.name, item.words, item.max, item.public, item.expose];
      if (item.kind === "identifiers") body.push(item.allow);
      return `${from}\0${JSON.stringify(body.map((value) => value ?? null))}`;
    };
    if (!next) changes.push({ kind: "rule-removed", id: rule.id, detail: "" });
    else if (next.kind !== rule.kind || sig(next) !== sig(rule))
      changes.push({ kind: "rule-changed", id: rule.id, detail: "" });
  }
  const baseUnits = new Map(baseMap.units.map((unit) => [unit.id, unit]));
  for (const unit of headMap.units) {
    if (typeof unit.id !== "string") continue;
    const prev = baseUnits.get(unit.id);
    if (!prev) changes.push({ kind: "unit-added", id: unit.id, detail: "" });
    else if (prev.path !== unit.path || prev.kind !== unit.kind)
      changes.push({ kind: "unit-changed", id: unit.id, detail: `${prev.path} -> ${unit.path}` });
  }
  const seen = new Set();
  for (const mode of ["open", "any"]) {
    const basePairs = pairMap(baseMap, mode);
    for (const [key, item] of pairMap(headMap, mode)) {
      if (basePairs.has(key) || seen.has(key)) continue;
      seen.add(key);
      const suffix = item.rule.kind === "names" ? " (names)" : "";
      const detail = `${item.rule.from} -> ${item.to}${suffix}`;
      changes.push({ kind: "edge-allowed", id: item.rule.id, detail });
    }
  }
  return changes;
}
function named(entry) {
  return `rule ${entry.rule} file ${entry.file} to ${entry.to} count ${entry.count}`;
}
function ticketOk(entry) {
  const ticket = typeof entry.ticket === "string" && /^#\d+$/.test(entry.ticket);
  const reason = typeof entry.reason === "string" && entry.reason.trim() !== "";
  return ticket && reason;
}
function textOf(change) {
  return `${change.kind} ${change.id}${change.detail === "" ? "" : ` ${change.detail}`}`;
}
function review(baseEntries, headEntries, baseMap, headMap, labels) {
  const errors = [];
  const added = baseEntries === null ? [] : addedEntries(baseEntries, headEntries);
  const loosened = baseMap === null ? [] : mapChanges(baseMap, headMap);
  const has = (name) => Array.isArray(labels) && labels.includes(name);
  if (baseEntries === null && !has(EXCEPTION))
    errors.push(`${BASELINE}: needs a maintainer-applied ${EXCEPTION} label`);
  if (baseMap === null && !has(MAP_LABEL))
    errors.push(`${MAP}: needs a maintainer-applied ${MAP_LABEL} label`);
  if (baseEntries !== null && added.length > 0 && !has(EXCEPTION)) {
    for (const entry of added)
      errors.push(`${named(entry)} needs a maintainer-applied ${EXCEPTION} label`);
  }
  if (baseEntries !== null && added.length > 0 && has(EXCEPTION)) {
    for (const entry of added)
      if (!ticketOk(entry)) errors.push(`${named(entry)} needs a ticket #N and a reason`);
  }
  if (baseMap !== null && loosened.length > 0 && !has(MAP_LABEL)) {
    for (const change of loosened)
      errors.push(`${textOf(change)} needs a maintainer-applied ${MAP_LABEL} label`);
  }
  const lines = [];
  for (const entry of added) lines.push(`added ${named(entry)}`);
  for (const change of loosened) lines.push(textOf(change));
  return { errors, summary: lines.join("\n") };
}
function readLabels() {
  const args = ["pr", "view"];
  if (process.env.PR_NUMBER) args.push(process.env.PR_NUMBER);
  const repo = process.env.PR_REPO || process.env.GITHUB_REPOSITORY;
  if (repo) args.push("--repo", repo);
  args.push("--json", "labels");
  const env = { ...process.env };
  const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
  if (token) env.GH_TOKEN = token;
  const result = spawnSync("gh", args, { encoding: "utf8", env });
  if (result.status !== 0) return null;
  const parsed = parseJson(result.stdout);
  if (typeof parsed !== "object" || parsed === null || !Array.isArray(parsed.labels)) return null;
  return parsed.labels.map((label) => (label ? label.name : "")).filter((name) => name !== "");
}
function loadSide(read, parse, absent) {
  if (read.kind === "fail") return { hard: false, value: null };
  if (read.kind === "absent") return { hard: false, value: absent };
  const value = parse(read.text);
  return value === null ? { hard: true, value: null } : { hard: false, value };
}
function die(path, hard) {
  console.error(`${path}: ${hard ? "invalid JSON" : "unreadable"}`);
  process.exit(1);
}
function main() {
  const headBase = loadSide(readHead(BASELINE), parseBaseline, null);
  if (headBase.hard || headBase.value === null) die(BASELINE, headBase.hard);
  const headMap = loadSide(readHead(MAP), parseMap, null);
  if (headMap.hard || headMap.value === null) die(MAP, headMap.hard);
  const merged = git(["merge-base", process.env.HYGIENE_BASE ?? "origin/v1-alpha", "HEAD"]);
  const rev = merged.status === 0 ? merged.stdout.trim() : "";
  const baseBaseline =
    rev === "" ? { hard: false, value: null } : loadSide(showAt(rev, BASELINE), parseBaseline, []);
  const baseMap =
    rev === ""
      ? { hard: false, value: null }
      : loadSide(showAt(rev, MAP), parseMap, { units: [], rules: [] });
  if (baseBaseline.hard) die(BASELINE, true);
  if (baseMap.hard) die(MAP, true);
  const preview = review(baseBaseline.value, headBase.value, baseMap.value, headMap.value, []);
  const needsLabel =
    baseBaseline.value === null || baseMap.value === null || preview.errors.length > 0;
  const labels = needsLabel ? readLabels() : [];
  const result = needsLabel
    ? review(baseBaseline.value, headBase.value, baseMap.value, headMap.value, labels)
    : preview;
  if (result.summary !== "") {
    console.log(result.summary);
    const file = process.env.GITHUB_STEP_SUMMARY;
    if (typeof file === "string" && file !== "") appendFileSync(file, `${result.summary}\n`);
  }
  if (result.errors.length === 0) return;
  for (const error of result.errors) console.error(error);
  process.exit(1);
}
const entry = process.argv[1] ? pathToFileURL(process.argv[1]).href : "";
if (entry === import.meta.url) main();
