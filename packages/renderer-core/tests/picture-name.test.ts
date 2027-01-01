import { describe, expect, it } from "vitest";
import * as renderer from "../src/index.js";

const nameOf = (url: string): string | undefined =>
  renderer.getPictureName?.({ kind: "image", key: "k", url });

const names = (urls: readonly string[]) => urls.map(nameOf);

describe("getPictureName", () => {
  it("a url that is not data is its own name", () => {
    const urls = [
      "",
      "hero.png",
      "/pictures/data:hero.png?v=1#a",
      "https://example.com/a/very/long/path/hero.svg",
      "blob:https://example.com/5b0e0c1e-8f3a-4a4e-9d55-1c2f3a4b5c6d",
    ];
    expect(names(urls)).toEqual(urls);
  });

  // The prints are of FNV-1a 32, computed apart from the code: a change of the print is seen.
  it("a data url is named by type, length and print", () => {
    const rows = [
      ["data:image/png;base64,iVBORw0KGgo=", "data:image/png (34 characters, 764a8c)"],
      ["DATA:image/png;base64,iVBORw0KGgo=", "data:image/png (34 characters, 13fecc)"],
      ["data:image/svg+xml;charset=utf-8,%3Csvg/%3E", "data:image/svg+xml (43 characters, 451968)"],
      [
        "data:image/vnd.microsoft.icon,AAAA",
        "data:image/vnd.microsoft.icon (34 characters, 2d379e)",
      ],
      ["data:image/x-icon;base64,AAAB", "data:image/x-icon (29 characters, 8784ee)"],
      // Units past ASCII, and a surrogate pair.
      ["data:image/svg+xml,<text>é😀</text>", "data:image/svg+xml (35 characters, 390bd2)"],
      // A print that starts with 0 keeps six digits.
      ["data:image/gif,40", "data:image/gif (17 characters, 013f4d)"],
    ] as const;
    expect(names(rows.map(([url]) => url))).toEqual(rows.map(([, name]) => name));
  });

  it("a data url with no plain type stays short", () => {
    const longest = `image/${"a".repeat(94)}`;
    const rows = [
      ["data:", "data: (5 characters, dac04d)"],
      ["data:,abc", "data: (9 characters, 63e9ed)"],
      ["data:;base64,AA==", "data: (17 characters, c2b7ff)"],
      ["data:image/png", "data: (14 characters, b925f2)"],
      ["data:image,abc", "data: (14 characters, f58dee)"],
      ["data:image/png/x,a", "data: (18 characters, e83a96)"],
      ["data: image/png,a", "data: (17 characters, 55c337)"],
      ['data:image/p"ng,a', "data: (17 characters, 6f4781)"],
      [`data:${longest},x`, `data:${longest} (107 characters, f10459)`],
      [`data:${longest}a,x`, "data: (108 characters, 1b6998)"],
    ] as const;
    expect(names(rows.map(([url]) => url))).toEqual(rows.map(([, name]) => name));
  });

  it("one different character gives another name", () => {
    const url = `data:image/png;base64,${"A".repeat(300)}`;
    const other = (at: number): string => `${url.slice(0, at)}B${url.slice(at + 1)}`;
    const urls = [url, other(22), other(170), other(url.length - 1)];
    expect(new Set(names(urls)).size).toBe(urls.length);
  });
});
