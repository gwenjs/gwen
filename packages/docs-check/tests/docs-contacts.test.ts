/**
 * @file The pages tell the contacts as `contacts.ts` and `plugin.ts` of physics-core run them.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { extractFences, type Fence } from "../src/fences.js";
import { checkFences } from "../src/snippets.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const read = (file: string): string => readFileSync(path.join(root, file), "utf8");

/** Every page of `docs/` but `superpowers`, and every package README but the physics-core one. */
function pages(): string[] {
  const docs = readdirSync(path.join(root, "docs"), { recursive: true })
    .map((entry) => entry.toString().split(path.sep).join("/"))
    .filter((entry) => entry.endsWith(".md") && !entry.startsWith("superpowers/"))
    .map((entry) => `docs/${entry}`);
  const readmes = readdirSync(path.join(root, "packages"))
    .filter((name) => name !== "physics-core")
    .map((name) => `packages/${name}/README.md`)
    .filter((file) => existsSync(path.join(root, file)));
  return [...docs, ...readmes];
}

/** The page with its Migration section and its generated README regions blanked, lines kept. */
function written(markdown: string): string {
  const blank = (text: string): string => text.replace(/[^\n]/g, "");
  return markdown
    .replace(/<!-- readme-exports:start[\s\S]*?<!-- readme-exports:end -->/g, blank)
    .replace(/^## Migration$[\s\S]*?(?=^## |(?![\s\S]))/gm, blank);
}

/** The top-level arguments of the bracket that opens at `open`, and their whole text. */
function argumentsAt(text: string, open: number): { args: string[]; inside: string } {
  const args: string[] = [];
  let depth = 0;
  let from = open + 1;
  for (let index = open; index < text.length; index += 1) {
    const char = text[index] ?? "";
    if ("([{".includes(char)) depth += 1;
    else if (")]}".includes(char)) depth -= 1;
    else if (char === "," && depth === 1) {
      args.push(text.slice(from, index));
      from = index + 1;
    }
    if (depth === 0) {
      args.push(text.slice(from, index));
      return {
        args: args.filter((arg) => arg.trim() !== ""),
        inside: text.slice(open + 1, index),
      };
    }
  }
  return { args, inside: text.slice(open + 1) };
}

/** `file:line reason` for each old `onContact` form of one page. */
function oldForms(file: string): string[] {
  const text = written(read(file));
  const lineOf = (index: number): number => text.slice(0, index).split("\n").length;
  const found: string[] = [];
  for (const match of text.matchAll(/\bonContact\(/g)) {
    const { args, inside } = argumentsAt(text, match.index + match[0].length - 1);
    const at = `${file}:${lineOf(match.index)}`;
    if (args.length > 1) found.push(`${at} second argument`);
    if (/\.(entityA|entityB|started)\b/.test(inside)) found.push(`${at} old callback`);
  }
  const noNormal =
    /contact[^.|]*(has no normal|does not carry the normal|n['’]a pas de normale|ne porte pas (encore )?la normale)/i;
  for (const [index, line] of text.split("\n").entries()) {
    const at = `${file}:${index + 1}`;
    if (/\bonContact\b/.test(line) && /\bregistry\b|\bregistre\b|ContactRegistry/i.test(line)) {
      found.push(`${at} registry`);
    }
    if (noNormal.test(line)) found.push(`${at} no normal`);
  }
  return found;
}

interface Page {
  file: string;
  own: "physics2d" | "physics3d";
  lang: "en" | "fr";
}

const PAGES: readonly Page[] = [
  { file: "docs/physics/physics2d-composables.md", own: "physics2d", lang: "en" },
  { file: "docs/fr/physics/physics2d-composables.md", own: "physics2d", lang: "fr" },
  { file: "docs/physics/physics3d-composables.md", own: "physics3d", lang: "en" },
  { file: "docs/fr/physics/physics3d-composables.md", own: "physics3d", lang: "fr" },
];

const CORE = [
  { file: "docs/api/physics-core.md", lang: "en" },
  { file: "docs/fr/api/physics-core.md", lang: "fr" },
] as const;

/** The text under `heading`, up to the next heading of its level or above, outside a fence. */
function sectionOf(markdown: string, heading: string): string {
  const level = heading.indexOf(" ");
  const next = new RegExp(`^#{1,${level}} `);
  const lines = markdown.split("\n");
  const start = lines.indexOf(heading);
  if (start < 0) return "";
  const body: string[] = [];
  let fenced = false;
  for (const line of lines.slice(start + 1)) {
    if (line.startsWith("```")) fenced = !fenced;
    if (!fenced && next.test(line)) break;
    body.push(line);
  }
  return body.join("\n");
}

const contactsOf = (file: string): string => sectionOf(read(file), "### Contacts");

/** The sentences of a section, fences left out. */
function sentences(section: string): string[] {
  return section
    .replace(/^```[\s\S]*?^```$/gm, "")
    .split(/(?<=[.!?])\s+|\n+/)
    .filter((sentence) => sentence.trim() !== "");
}

const holds = (section: string, ...words: RegExp[]): boolean =>
  sentences(section).some((sentence) => words.every((word) => word.test(sentence)));

const WORDS = {
  en: {
    actorOnly: /\bonly in an actor\b/,
    copy: /\b[Cc]opy\b/,
    reused: /\breused\b/,
    toward: /toward the actor/,
    below: /below 0/,
    above: /above 0/,
    sensorPair: /[Ss]ensor pair/,
    negation: /\b(no|not|never|neither)\b/,
    order:
      /`physics:collision`.*`onContact`.*`onAnyContact`.*\bone pair\b.*\bnext\b.*`onEnter`.*`onExit`/,
    plugin:
      /`physics:collision`.*`onContacts`.*`onContactsLazy`.*\bpair by pair\b.*`onEnter`.*`onExit`/,
  },
  fr: {
    actorOnly: /\bque dans un acteur\b/,
    copy: /\b[Cc]opiez\b/,
    reused: /réutilisé/,
    toward: /vers l'acteur/,
    below: /sous 0/,
    above: /au-dessus de 0/,
    sensorPair: /[Pp]aire avec un capteur/,
    negation: /\b(aucun|aucune|pas|jamais|ni)\b/,
    order:
      /`physics:collision`.*`onContact`.*`onAnyContact`.*\bune paire\b.*suivante.*`onEnter`.*`onExit`/,
    plugin:
      /`physics:collision`.*`onContacts`.*`onContactsLazy`.*\bpaire par paire\b.*`onEnter`.*`onExit`/,
  },
};

/** The facts of A2 that the `### Contacts` section of `page` does not say. */
function missingFacts({ file, own, lang }: Page): string[] {
  const words = WORDS[lang];
  const section = contactsOf(file);
  const facts: readonly (readonly [string, boolean])[] = [
    ["onContact form", section.includes("onContact((other, contact)")],
    ["onContactEnd form", section.includes("onContactEnd((other)")],
    ["onAnyContact form", section.includes("onAnyContact((a, b, contact)")],
    ["zones", ["`onEnter`", "`onExit`", "`touching`"].every((name) => section.includes(name))],
    ["actor only", holds(section, /`onContact`/, words.actorOnly)],
    ["reused contact", holds(section, words.reused)],
    ["copy", holds(section, words.copy)],
    ["dev error", section.includes("PHYSICS:CONTACT_EXPIRED")],
    ["normal toward the actor", holds(section, words.toward)],
    [
      "floor sign",
      holds(section, /`normalY`/, own === "physics2d" ? words.below : words.above) &&
        !holds(section, /`normalY`/, own === "physics2d" ? words.above : words.below),
    ],
    ["sensor pair", holds(section, words.sensorPair, /`onContact`/, words.negation)],
    ["tilemap", holds(section, /tilemap/i, /`onContact`/, words.negation)],
    ["tilemap touching", holds(section, /tilemap/i, /`touching`/)],
  ];
  return facts.filter(([, said]) => !said).map(([fact]) => `${file}: ${fact}`);
}

describe("contact pages", () => {
  it("no page nor README shows the old onContact form", () => {
    expect(pages().flatMap(oldForms)).toEqual([]);
  });

  it("each composables page has a Contacts section with the new rules", () => {
    for (const { file } of PAGES) {
      const sections = read(file)
        .split("\n")
        .filter((line) => line === "### Contacts").length;
      expect({ file, sections }).toEqual({ file, sections: 1 });
    }
    expect(PAGES.flatMap(missingFacts)).toEqual([]);
  });

  it("each Contacts section compiles a stomp example and a coin example", () => {
    const fences: Fence[] = [];
    for (const { file, own } of PAGES) {
      const own2d = own === "physics2d";
      const found = extractFences(contactsOf(file), file);
      expect({ file, tags: found.map((fence) => fence.tag) }).toEqual({
        file,
        tags: ["check", "check"],
      });
      const stomp = found[0]?.code ?? "";
      const coin = found[1]?.code ?? "";
      expect(stomp, file).toContain("onContact((other, contact)");
      // Up is `-y` in 2D and `+y` in 3D.
      expect(stomp, file).toMatch(own2d ? /contact\.normalY < -0\.\d/ : /contact\.normalY > 0\.\d/);
      expect(coin, file).toContain("sensor: true");
      expect(coin, file).toContain(".onEnter(");
      for (const code of [stomp, coin]) {
        expect(code, file).toMatch(new RegExp(`from ["']@gwenjs/${own}["']`));
      }
      fences.push(...found);
    }
    expect(checkFences(fences).map((failure) => failure.message)).toEqual([]);
  });

  it("the contact pages give the call order pair by pair", () => {
    for (const { file, lang } of PAGES) {
      const said = holds(contactsOf(file), WORDS[lang].order);
      expect({ file, said }).toEqual({ file, said: true });
    }
    for (const { file, lang } of CORE) {
      const callbacks = sectionOf(read(file), "## Callbacks");
      const plugin = sectionOf(read(file), "## Plugin");
      expect({ file, callbacks: holds(callbacks, WORDS[lang].order) }).toEqual({
        file,
        callbacks: true,
      });
      expect({ file, plugin: holds(plugin, WORDS[lang].plugin) }).toEqual({ file, plugin: true });
      const consumer = plugin.match(/`onContact` callbacks?|callbacks? `onContact`/g) ?? [];
      expect({ file, consumer }).toEqual({ file, consumer: [] });
    }
  });

  it("the physics-core Callbacks text tells onContact without a registry", () => {
    for (const { file } of CORE) {
      const callbacks = sectionOf(read(file), "## Callbacks");
      const named =
        callbacks.match(/regist(ry|re)|\bemit\b|clearEngineContacts|removeEntity|\bglobal\b/gi) ??
        [];
      expect({ file, named }).toEqual({ file, named: [] });
      const thrown = holds(callbacks, /`onContact`/, /`CORE:OUTSIDE_ACTOR_CONTEXT`/);
      expect({ file, thrown }).toEqual({ file, thrown: true });
    }
  });

  it("the actor lookup example subscribes with onContact", () => {
    const fences: Fence[] = [];
    for (const file of ["docs/essentials/actors.md", "docs/fr/essentials/actors.md"]) {
      const found = extractFences(read(file), file).filter((fence) =>
        fence.code.includes("useActorLookup(Enemy)"),
      );
      expect({ file, found: found.length }).toEqual({ file, found: 1 });
      const code = found[0]?.code ?? "";
      expect(code, file).toContain("onContact((other) =>");
      expect(code, file).not.toMatch(/onContact\s*:/);
      fences.push(...found);
    }
    expect(checkFences(fences).map((failure) => failure.message)).toEqual([]);
  });
});
