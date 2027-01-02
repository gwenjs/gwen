// @vitest-environment happy-dom
/** `isSvgPicture`: what the url of a picture says, then what the browser says of its file. */
import { afterEach, describe, expect, it, vi } from "vitest";
import * as core from "../src/index.js";

const SITE = "http://game.test";

function ask(url: string): boolean | undefined {
  const image = new Image();
  image.src = url;
  return core.isSvgPicture?.(image);
}

const answers = (urls: readonly string[]) => urls.map((url) => [url, ask(url)]);

/** The browser keeps one resource entry, under `name`, that says `contentType`. */
function loaded(name: string, contentType?: string): void {
  const entry = {
    name,
    entryType: "resource",
    startTime: 0,
    duration: 0,
    toJSON: () => ({}),
    ...(contentType === undefined ? {} : { contentType }),
  };
  vi.spyOn(performance, "getEntriesByName").mockImplementation((asked, type) =>
    asked === name && type === "resource" ? [entry] : [],
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("isSvgPicture", () => {
  it("an address that is an SVG answers true", () => {
    const urls = [
      `${SITE}/a.svg`,
      `${SITE}/A.SVG`,
      `${SITE}/a.Svg?v=1`,
      `${SITE}/a.svg#icon`,
      `${SITE}/a.svg?v=.png#b.png`,
      "data:image/svg+xml,<svg/>",
      "data:image/svg+xml;base64,PHN2Zy8+",
    ];
    expect(answers(urls)).toEqual(urls.map((url) => [url, true]));
  });

  it("an entry under either name answers true", () => {
    const seen = [
      [`${SITE}/plain`, `${SITE}/plain`],
      // An extension that says no kind of picture.
      [`${SITE}/badge.php`, `${SITE}/badge.php`],
      // Chromium and Firefox name the entry with the hash.
      [`${SITE}/hashed#a`, `${SITE}/hashed#a`],
      // A file already loaded adds no entry: its name has no hash.
      [`${SITE}/both#c`, `${SITE}/both`],
    ].map(([url = "", name = ""]) => {
      loaded(name, "image/svg+xml");
      const answer = ask(url);
      vi.restoreAllMocks();
      return [url, answer];
    });
    expect(seen).toEqual([
      [`${SITE}/plain`, true],
      [`${SITE}/badge.php`, true],
      [`${SITE}/hashed#a`, true],
      [`${SITE}/both#c`, true],
    ]);
  });

  it("an address that is not an SVG answers false", () => {
    const urls = [
      "",
      `${SITE}/a.png`,
      `${SITE}/a.PNG#b.svg`,
      `${SITE}/a.jpg`,
      `${SITE}/a.jpeg`,
      `${SITE}/a.webp`,
      `${SITE}/a.gif`,
      `${SITE}/a.avif`,
      `${SITE}/a.png?x=.svg`,
      `${SITE}/get?file=a.svg`,
      `${SITE}/a.svgz`,
      "data:image/png;base64,AAAA",
      "data:text/plain,a.svg",
      "blob:http://game.test/0b6b2f0e-7d0a-4f52-9a53-2f3c1d9a8e11",
    ];
    expect(answers(urls)).toEqual(urls.map((url) => [url, false]));

    // A file the browser says nothing of, as Safari does, or says another kind of.
    const kinds = [undefined, "", "image/png", "text/html"];
    const seen = kinds.map((kind) => {
      loaded(`${SITE}/plain`, kind);
      const answer = ask(`${SITE}/plain`);
      vi.restoreAllMocks();
      return [kind, answer];
    });
    expect(seen).toEqual(kinds.map((kind) => [kind, false]));
  });

  it("a bitmap address asks nothing of performance", () => {
    const asked = vi.spyOn(performance, "getEntriesByName");
    const urls = [`${SITE}/a.png`, `${SITE}/a.JPG?v=1`, "data:image/webp;base64,AAAA"];
    expect(answers(urls)).toEqual(urls.map((url) => [url, false]));
    expect(asked).not.toHaveBeenCalled();
    // The same spy sees the question of an address with no extension.
    ask(`${SITE}/plain`);
    expect(asked).toHaveBeenCalledWith(`${SITE}/plain`, "resource");
  });
});
