/**
 * Two renderers draw the same look the same way: each rule of `#gwen/visual` is written on the EN
 * page, on the FR page and in the doc comments of `visual.ts`.
 */
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url));

function read(relative: string): string {
  return readFileSync(`${REPO_ROOT}${relative}`, "utf8");
}

/** A source that may not be there yet: then every rule of it is missing. */
function readSource(relative: string): string {
  return existsSync(`${REPO_ROOT}${relative}`) ? read(relative) : "";
}

const flat = (text: string): string => text.replace(/\s+/g, " ");

/** The text of one `## ` section of a page, on one line. */
function section(page: string, title: string): string {
  const start = page.indexOf(`## ${title}\n`);
  if (start === -1) return "";
  const end = page.indexOf("\n## ", start + 1);
  return flat(page.slice(start, end === -1 ? page.length : end));
}

/** The doc comments of a source, without their stars, on one line. */
function docComments(source: string): string {
  return flat(
    [...source.matchAll(/\/\*\*([\s\S]*?)\*\//g)]
      .map((match) => (match[1] ?? "").replace(/^\s*\* ?/gm, ""))
      .join(" "),
  );
}

const enPage = read("docs/api/visual.md");
const frPage = read("docs/fr/api/visual.md");
const comments = docComments(read("packages/schema/src/visual.ts"));
const enRules = section(enPage, "Rules");
const frRules = section(frPage, "Règles");

interface Rule {
  readonly en: string;
  readonly fr: string;
  /** The words of the doc comment, when they are not those of the EN page. */
  readonly source?: string;
  /** The page has a section of its own for this rule, so it is read on the whole page. */
  readonly anywhere?: true;
}

/** `place: words` for each text that does not hold its words. */
function absent(
  rows: readonly { readonly place: string; readonly text: string; readonly words: string }[],
): string[] {
  return rows
    .filter(({ text, words }) => !text.includes(words))
    .map(({ place, words }) => `${place}: ${words}`);
}

/** Every place where a rule is not written. */
function missing(rules: readonly Rule[]): string[] {
  return absent(
    rules.flatMap((rule) => [
      { place: "EN page", text: rule.anywhere ? flat(enPage) : enRules, words: rule.en },
      { place: "FR page", text: rule.anywhere ? flat(frPage) : frRules, words: rule.fr },
      { place: "visual.ts", text: comments, words: rule.source ?? rule.en },
    ]),
  );
}

/** A point of a renderer-core page. With `comment`, the doc comment says it too. */
interface Point {
  readonly en: string;
  readonly fr: string;
  readonly comment?: true;
}

/** The points of `pictureOf` and `forgetPicture`; those of their contract in their doc comment. */
const PICTURE_POINTS: readonly Point[] = [
  {
    comment: true,
    en: "While the file loads, `source` is undefined and `ready` is pending.",
    fr: "Tant que le fichier charge, `source` est indéfini et `ready` est en attente.",
  },
  {
    en: "It is the same object for everybody, and it is filled in place: a renderer reads `source` when it draws and draws nothing until then. There is no placeholder.",
    fr: "C'est le même objet pour tous, rempli sur place : un renderer lit `source` quand il dessine et ne dessine rien avant. Il n'y a pas d'image d'attente.",
  },
  {
    comment: true,
    en: "Two looks, or ten actors, with one url get the same object, so one load.",
    fr: "Deux looks, ou dix acteurs, avec une même url reçoivent le même objet, donc un seul chargement.",
  },
  {
    comment: true,
    en: "The url is the file: another `key` changes nothing, and each engine has its own pictures.",
    fr: "L'url désigne le fichier : une autre `key` ne change rien, et chaque moteur a ses propres images.",
  },
  {
    en: "A url already asked comes first, then a load.",
    fr: "Une url déjà demandée passe d'abord, puis un chargement.",
  },
  {
    en: "`pictureOf` never reads the `assets` service: a plugin that preloads pictures calls `pictureOf` too, so there is one object. A picture loaded another way is loaded again by the loader (the cache of the browser may answer).",
    fr: "`pictureOf` ne lit jamais le service `assets` : un plugin qui précharge des images appelle aussi `pictureOf`, il n'y a donc qu'un objet. Une image chargée autrement est chargée de nouveau par le chargeur (le cache du navigateur peut répondre).",
  },
  {
    comment: true,
    en: "A picture that cannot be loaded rejects `ready` with `RENDERER:IMAGE_LOAD_FAILED`: the url is in the message and the browser error is its `cause`.",
    fr: "Une image qui ne peut pas être chargée rejette `ready` avec `RENDERER:IMAGE_LOAD_FAILED` : l'url est dans le message et l'erreur du navigateur est sa `cause`.",
  },
  {
    comment: true,
    en: "The engine forgets the url: the next `pictureOf` is a new object and a new request. The old object stays failed. The loader never tries again alone.",
    fr: "Le moteur oublie l'url : le `pictureOf` suivant est un nouvel objet et une nouvelle requête. L'ancien objet reste en échec. Le chargeur ne réessaie jamais seul.",
  },
  {
    en: "`ready` stays rejected and is not caught inside: when no renderer handles it, the browser reports it, with the url. A renderer must not swallow it.",
    fr: "`ready` reste rejetée et n'est pas attrapée à l'intérieur : quand aucun renderer ne la traite, le navigateur la signale, avec l'url. Un renderer ne doit pas l'avaler.",
  },
  {
    en: "The loader holds the engine weakly and opens nothing else, so there is nothing to call when the engine ends. A load that ends after the engine throws nothing.",
    fr: "Le chargeur tient le moteur faiblement et n'ouvre rien d'autre : il n'y a rien à appeler à la fin du moteur. Un chargement qui finit après le moteur ne lève rien.",
  },
  {
    en: "The GPU textures belong to each renderer.",
    fr: "Les textures GPU appartiennent à chaque renderer.",
  },
  {
    en: "`source` is always an `HTMLImageElement`, its alpha is not multiplied.",
    fr: "`source` est toujours un `HTMLImageElement`, son alpha n'est pas multiplié.",
  },
  {
    comment: true,
    en: 'A url of another origin is loaded with `crossOrigin = "anonymous"`, else a canvas and WebGL refuse its pixels later. A url of the same origin gets no attribute, so a CSS picture of the same file can use the same cache.',
    fr: 'Une url d\'une autre origine est chargée avec `crossOrigin = "anonymous"`, sinon un canvas et WebGL refuseraient ensuite ses pixels. Une url de la même origine ne reçoit aucun attribut : une image CSS du même fichier peut utiliser le même cache.',
  },
  {
    comment: true,
    en: "The server of the other origin must send `Access-Control-Allow-Origin`, with `*` or the origin of the game. Without it: `RENDERER:IMAGE_LOAD_FAILED`.",
    fr: "Le serveur de l'autre origine doit envoyer `Access-Control-Allow-Origin`, avec `*` ou l'origine du jeu. Sans lui : `RENDERER:IMAGE_LOAD_FAILED`.",
  },
  {
    comment: true,
    en: "An SVG can say no size: its root gives neither `width` nor `height` as a length (nothing, `100%`, `auto`).",
    fr: "Un SVG peut ne dire aucune taille : sa racine ne donne ni `width` ni `height` en longueur (rien, `100%`, `auto`).",
  },
  {
    comment: true,
    en: "`pictureOf` then gives it the size of its `viewBox`, rounded, at least 1.",
    fr: "`pictureOf` lui donne alors la taille de son `viewBox`, arrondie, au moins 1.",
  },
  {
    comment: true,
    en: "Without a usable `viewBox`, the size is 300 by 150.",
    fr: "Sans `viewBox` utilisable, la taille est 300 sur 150.",
  },
  {
    comment: true,
    en: "`source` may then hold a `data:` url.",
    fr: "`source` peut alors contenir une url `data:`.",
  },
  {
    comment: true,
    en: "To find such a file, some pictures are read a second time: those of natural width 300 or natural height 150 whose url names no bitmap.",
    fr: "Pour trouver un tel fichier, certaines images sont lues une seconde fois : celles de largeur naturelle 300 ou de hauteur naturelle 150 dont l'url ne désigne pas un bitmap.",
  },
  {
    comment: true,
    en: "The second read uses `fetch`. A `data:` url is read without it.",
    fr: "La seconde lecture utilise `fetch`. Une url `data:` est lue sans lui.",
  },
  {
    en: "WebKit asks the server again at each second read, whatever the cache headers. Chromium and Firefox ask again only with `no-store`.",
    fr: "WebKit redemande le fichier au serveur à chaque seconde lecture, quels que soient les en-têtes de cache. Chromium et Firefox ne le redemandent qu'avec `no-store`.",
  },
  {
    comment: true,
    en: "An SVG that cannot be read or repaired is refused: `RENDERER:IMAGE_LOAD_FAILED`.",
    fr: "Un SVG qui ne peut pas être lu ou réparé est refusé : `RENDERER:IMAGE_LOAD_FAILED`.",
  },
  {
    comment: true,
    en: "To repair it, write `width` and `height` in the root of the SVG, not 300 wide nor 150 tall.",
    fr: "Pour le réparer, écrivez `width` et `height` dans la racine du SVG, ni 300 de large ni 150 de haut.",
  },
  {
    comment: true,
    en: "Or allow the file in `connect-src` and `data:` in `img-src` of your CSP.",
    fr: "Ou autorisez le fichier dans `connect-src` et `data:` dans `img-src` de votre CSP.",
  },
  {
    comment: true,
    en: "A url with no extension whose read fails is not refused: it stays as the browser sizes it.",
    fr: "Une url sans extension dont la lecture échoue n'est pas refusée : elle reste à la taille que lui donne le navigateur.",
  },
  {
    comment: true,
    en: "A picture with a natural width or height of 0 is refused too: `RENDERER:IMAGE_LOAD_FAILED`, with no `cause`.",
    fr: "Une image de largeur ou de hauteur naturelle 0 est refusée aussi : `RENDERER:IMAGE_LOAD_FAILED`, sans `cause`.",
  },
  {
    comment: true,
    en: "The engine drops the url of `ref`, for a plugin that frees pictures: the next `pictureOf` is a new object and a new load.",
    fr: "Le moteur retire l'url de `ref`, pour un plugin qui libère des images : le `pictureOf` suivant est un nouvel objet et un nouveau chargement.",
  },
  {
    comment: true,
    en: "It goes by url: another `key` with the same url drops it. Another engine keeps its picture.",
    fr: "Tout se fait par url : une autre `key` avec la même url la retire. Un autre moteur garde son image.",
  },
  {
    comment: true,
    en: "It touches nothing else: who holds the old object keeps `source` and `ready`, and a load that runs goes on. When the old load fails later, the new picture stays.",
    fr: "Il ne touche à rien d'autre : qui tient l'ancien objet garde `source` et `ready`, et un chargement en cours continue. Si l'ancien chargement échoue ensuite, la nouvelle image reste.",
  },
  {
    comment: true,
    en: "For a url never asked, or after `engine.stop()`, it does nothing and throws nothing.",
    fr: "Pour une url jamais demandée, ou après `engine.stop()`, il ne fait rien et ne lève rien.",
  },
  {
    comment: true,
    en: "The browser may answer the new load from its own cache.",
    fr: "Le navigateur peut répondre au nouveau chargement depuis son propre cache.",
  },
];

/** The points of `checkHexColor`, on its page and in its doc comment. */
const COLOUR_POINTS: readonly Point[] = [
  {
    comment: true,
    en: "In development, a text that is not `#rgb` or `#rrggbb` throws `RENDERER:COLOR_INVALID`, with the colour received and the two forms.",
    fr: "En développement, un texte qui n'est ni `#rgb` ni `#rrggbb` lève `RENDERER:COLOR_INVALID`, avec la couleur reçue et les deux formes.",
  },
  {
    comment: true,
    en: "It is for every renderer: a value typed `BoxLook` or `HexColor` first is checked for its `#` only by the types.",
    fr: "Elle sert à tous les renderers : sur une valeur d'abord typée `BoxLook` ou `HexColor`, les types ne vérifient que le `#`.",
  },
  {
    comment: true,
    en: "In production it does nothing and adds no byte to a game.",
    fr: "En production, elle ne fait rien et n'ajoute aucun octet au jeu.",
  },
];

describe("docs #gwen/visual rules", () => {
  it("visual pose rules", () => {
    expect(
      missing([
        {
          en: "A look follows the drawn pose of the actor (place, rotation, scale). No call per frame.",
          fr: "Un look suit la pose dessinée de l'acteur (place, rotation, échelle). Aucun appel par image.",
        },
        {
          en: "An actor with no 2D transform is drawn at (0, 0) of the world, rotation 0, scale 1.",
          fr: "Un acteur sans transform 2D est dessiné en (0, 0) du monde, rotation 0, échelle 1.",
        },
        {
          en: "Without a camera, (0, 0) is the centre of the screen at zoom 1",
          fr: "Sans caméra, (0, 0) est le centre de l'écran au zoom 1",
        },
      ]),
    ).toEqual([]);
  });

  it("visual hidden rules", () => {
    expect(
      missing([
        {
          en: "Nothing is drawn while the actor sleeps or waits in a pool.",
          fr: "Rien n'est dessiné tant que l'acteur dort ou attend dans un pool.",
        },
        {
          en: "An actor given back to its pool while a modal scene covers its own scene is not drawn.",
          fr: "Un acteur rendu à son pool pendant qu'une scène modale couvre sa propre scène n'est pas dessiné.",
        },
      ]),
    ).toEqual([]);
  });

  it("visual order rules", () => {
    expect(
      missing([
        {
          en: "`order` is any finite number: 0.5 goes between 0 and 1.",
          fr: "`order` est un nombre fini quelconque : 0.5 passe entre 0 et 1.",
        },
        {
          en: "The default `order` is 0. A higher `order` is in front.",
          fr: "Le `order` par défaut est 0. Un `order` plus grand passe devant.",
        },
        {
          en: "For equal orders, the look created last is in front, and `set({ order })` with the same value does not change that.",
          fr: "À ordre égal, le look créé en dernier passe devant, et `set({ order })` avec la même valeur n'y change rien.",
        },
      ]),
    ).toEqual([]);
  });

  it("visual default rules", () => {
    expect(
      missing([
        {
          en: "`opacity` goes from 0 to 1. The default is 1.",
          fr: "`opacity` va de 0 à 1. Le défaut est 1.",
        },
        { en: "`visible` is true by default.", fr: "`visible` vaut true par défaut." },
        {
          en: "`round` draws an ellipse in the box.",
          fr: "`round` dessine une ellipse dans la boîte.",
        },
        {
          en: "A colour is `#rgb` or `#rrggbb`. Another one is a type error at `useBox`, `useImage` and `set`.",
          fr: "Une couleur est `#rgb` ou `#rrggbb`. Une autre est une erreur de type à `useBox`, `useImage` et `set`.",
          source: "`#rgb` or `#rrggbb`, checked at `useBox`, `useImage` and `set`.",
          anywhere: true,
        },
      ]),
    ).toEqual([]);
  });

  it("size from the frame", () => {
    expect(
      missing([
        {
          en: "A picture with no `w`, `h` and `repeat` has the size of its `frame`, or of the whole file: one unit for one pixel.",
          fr: "Une image sans `w`, `h` ni `repeat` a la taille de sa `frame`, ou du fichier entier : une unité pour un pixel.",
        },
      ]),
    ).toEqual([]);
  });

  it("one side keeps the ratio", () => {
    expect(
      missing([
        {
          en: "With one side given and no `repeat`, the other side keeps the ratio of the `frame`, or of the whole file: `frame: [0, 0, 16, 32]` with `w: 32` gives 32 by 64.",
          fr: "Avec un seul côté donné et sans `repeat`, l'autre côté garde le rapport de la `frame`, ou du fichier entier : `frame: [0, 0, 16, 32]` avec `w: 32` donne 32 sur 64.",
        },
      ]),
    ).toEqual([]);
  });

  it("one side of a repeated picture", () => {
    expect(
      missing([
        {
          en: "With one side given and `repeat`, the other side is that side of one copy: `w: 640, repeat: [32, 16]` gives 640 by 16.",
          fr: "Avec un seul côté donné et `repeat`, l'autre côté est celui d'une copie : `w: 640, repeat: [32, 16]` donne 640 sur 16.",
        },
      ]),
    ).toEqual([]);
  });

  it("size of one copy", () => {
    expect(
      missing([
        {
          en: "With `repeat` and no side given, the size is that of one copy.",
          fr: "Avec `repeat` et aucun côté donné, la taille est celle d'une copie.",
        },
      ]),
    ).toEqual([]);
  });

  it("set computes a missing side again", () => {
    expect(
      missing([
        {
          en: "`set` of the other side or of `frame` computes again a side that was never given: `set({ w })` computes `h` again when `h` was never given.",
          fr: "`set` de l'autre côté ou de `frame` recalcule un côté jamais donné : `set({ w })` recalcule `h` quand `h` n'a jamais été donné.",
        },
      ]),
    ).toEqual([]);
  });

  it("visual anchor rule", () => {
    expect(
      missing([
        {
          en: "`anchor` takes any finite number. The default is the centre.",
          fr: "`anchor` accepte tout nombre fini. Le défaut est le centre.",
        },
        {
          en: "From 0 to 1 it is a point of the look; outside, the look is beside the actor: `anchor: [0.5, 2]` on a life bar puts it above.",
          fr: "De 0 à 1, c'est un point du look ; au-delà, le look est à côté de l'acteur : `anchor: [0.5, 2]` sur une barre de vie la place au-dessus.",
        },
        { en: "No renderer clamps it.", fr: "Aucun renderer ne le ramène entre 0 et 1." },
      ]),
    ).toEqual([]);
    expect(comments).not.toContain("`anchor` goes from 0 to 1");
  });

  it("visual hud text rules", () => {
    const enText = section(enPage, "Screen text");
    const frText = section(frPage, "Texte à l'écran");
    const rules: readonly { readonly en: string; readonly fr: string }[] = [
      {
        en: '`name` names the text, it is not a unique key: two callers that ask for "score" have one text each.',
        fr: '`name` nomme le texte, ce n\'est pas une clé unique : deux appelants qui demandent "score" ont chacun leur texte.',
      },
      {
        en: "Several texts in one corner are stacked, the first created on top; a hidden text takes no place.",
        fr: "Plusieurs textes dans un même coin s'empilent, le premier créé en haut ; un texte caché ne prend pas de place.",
      },
      {
        en: "`useHudText` is called in an actor, a system or a scene.",
        fr: "`useHudText` s'appelle dans un acteur, un système ou une scène.",
      },
      {
        en: "The text leaves with its owner, is hidden while its owner sleeps or waits in a pool, and stays on the screen under a modal scene.",
        fr: "Le texte part avec son propriétaire, est caché tant que son propriétaire dort ou attend dans un pool, et reste à l'écran sous une scène modale.",
      },
      {
        en: "The text shows as written: spaces are kept, `\\n` makes a line, there is no automatic wrap.",
        fr: "Le texte s'affiche tel qu'il est écrit : les espaces sont gardés, `\\n` fait une ligne, sans retour à la ligne automatique.",
      },
      {
        en: "An empty text, or one that was never set, takes no place in the stack, like a hidden one.",
        fr: "Un texte vide, ou jamais donné, ne prend pas de place dans la pile, comme un texte caché.",
      },
      {
        en: "The texts belong to the whole screen, not to a viewport: with two viewports, or when one goes away, they stay in the corners of the screen.",
        fr: "Les textes appartiennent à tout l'écran, pas à un viewport : avec deux viewports, ou quand l'un disparaît, ils restent dans les coins de l'écran.",
      },
      {
        en: "The look of the text (font, colour, CSS hook) belongs to each renderer.",
        fr: "L'apparence du texte (police, couleur, prise CSS) appartient à chaque renderer.",
      },
    ];
    expect(
      absent(
        rules.flatMap((rule) => [
          { place: "EN page", text: enText, words: rule.en },
          { place: "FR page", text: frText, words: rule.fr },
          { place: "visual.ts", text: comments, words: rule.en },
        ]),
      ),
    ).toEqual([]);
  });

  it("an svg with no size", () => {
    expect(
      absent([
        {
          place: "EN visual page",
          text: enRules,
          words: "For an SVG with no size, the pixels of `frame` are the units of its `viewBox`.",
        },
        {
          place: "FR visual page",
          text: frRules,
          words: "Pour un SVG sans taille, les pixels de `frame` sont les unités de son `viewBox`.",
        },
      ]),
    ).toEqual([]);
  });

  it("getPictureName and the two limits of an svg", () => {
    const en = read("docs/api/renderer-core.md");
    const fr = read("docs/fr/api/renderer-core.md");
    const inCode = docComments(readSource("packages/renderer-core/src/picture-of.ts"));
    const limits = [
      {
        en: "Known limit: an SVG in UTF-16 with no size is not repaired. It stays 300 by 150, with no message. Save it in UTF-8.",
        fr: "Limite connue : un SVG en UTF-16 sans taille n'est pas réparé. Il reste à 300 sur 150, sans message. Enregistrez-le en UTF-8.",
      },
      {
        en: "Known limit: a `<?xml-stylesheet?>` before the root is lost when the file is repaired. Put the style in the root, or write a size.",
        fr: "Limite connue : un `<?xml-stylesheet?>` avant la racine est perdu quand le fichier est réparé. Mettez le style dans la racine, ou écrivez une taille.",
      },
    ];
    expect(
      absent([
        { place: "EN page", text: en, words: "\n### `getPictureName(ref)`\n" },
        { place: "FR page", text: fr, words: "\n## `getPictureName(ref)`\n" },
        ...limits.flatMap((limit) => [
          { place: "EN page", text: flat(en), words: limit.en },
          { place: "FR page", text: flat(fr), words: limit.fr },
          { place: "picture-of.ts", text: inCode, words: limit.en },
        ]),
      ]),
    ).toEqual([]);
  });

  it("the limit of a stretched svg in firefox", () => {
    const en = flat(read("docs/api/renderer-core.md"));
    const fr = flat(read("docs/fr/api/renderer-core.md"));
    const inCode = docComments(readSource("packages/renderer-core/src/picture-of.ts"));
    // Each row starts with the end of the stylesheet limit: the new one comes just after it.
    const limit =
      "Known limit: in Firefox, `drawImage` keeps the ratio of an SVG that says its size, so a stretched one does not fill its box. Draw it at its own size on a canvas, then stretch that canvas.";
    const frLimit =
      "Limite connue : dans Firefox, `drawImage` garde le rapport d'un SVG qui dit sa taille : étiré, il ne remplit pas sa boîte. Dessinez-le à sa propre taille sur un canvas, puis étirez ce canvas.";
    expect(
      absent([
        { place: "EN page", text: en, words: `or write a size. - ${limit}` },
        { place: "FR page", text: fr, words: `ou écrivez une taille. - ${frLimit}` },
        { place: "picture-of.ts", text: inCode, words: `or write a size. ${limit}` },
      ]),
    ).toEqual([]);
  });

  it("isSvgPicture is on the renderer-core pages", () => {
    const en = read("docs/api/renderer-core.md");
    const fr = read("docs/fr/api/renderer-core.md");
    const inCode = docComments(read("packages/renderer-core/src/svg-size.ts"));
    /** The text under the heading of `isSvgPicture`, on one line. */
    const own = (page: string): string => {
      const [, after = ""] = page.split(/\n##+ `isSvgPicture\(image\)`\n/);
      return flat(after.split(/\n##+ /)[0] ?? "");
    };
    const points: readonly Point[] = [
      {
        comment: true,
        en: "`true`: an address that ends in `.svg`, in any case, before `?` or `#`, and a `data:image/svg+xml` url.",
        fr: "`true` : une adresse qui finit par `.svg`, quelle que soit la casse, avant `?` ou `#`, et une url `data:image/svg+xml`.",
      },
      {
        comment: true,
        en: "`true` too for an address that does not say its kind (no extension, or another one, as in `/badge.php`) and whose file the browser says is `image/svg+xml`, in its `performance` entries.",
        fr: "`true` aussi pour une adresse qui ne dit pas son type (sans extension, ou avec une autre, comme `/badge.php`) et dont le navigateur dit, dans ses entrées `performance`, que le fichier est `image/svg+xml`.",
      },
      {
        comment: true,
        en: "`false`: a bitmap address, another `data:` url, a `blob:` url even of an SVG, and a file whose kind the browser does not say or says to be another one.",
        fr: "`false` : une adresse de bitmap, une autre url `data:`, une url `blob:` même d'un SVG, et un fichier dont le navigateur ne dit pas le type ou en dit un autre.",
      },
      {
        comment: true,
        en: "Safari never gives the `contentType` of a file: there, an address that does not say its kind gives `false`.",
        fr: "Safari ne donne jamais le `contentType` d'un fichier : là, une adresse qui ne dit pas son type donne `false`.",
      },
      {
        comment: true,
        en: "Ask it once the picture is loaded.",
        fr: "Appelez-la une fois l'image chargée.",
      },
      {
        comment: true,
        en: "It keeps nothing: a caller that asks at each frame keeps the answer.",
        fr: "Elle ne garde rien : qui l'appelle à chaque frame garde la réponse.",
      },
      {
        comment: true,
        en: "It reads the `src` of the image: after `pictureOf` has given an SVG a size, that is a `data:` url.",
        fr: "Elle lit le `src` de l'image : après que `pictureOf` a donné une taille à un SVG, c'est une url `data:`.",
      },
      {
        comment: true,
        en: "After 250 files (the default of `performance`), the browser may no longer say the kind of a new one.",
        fr: "Après 250 fichiers (le défaut de `performance`), le navigateur peut ne plus dire le type d'un nouveau.",
      },
    ];
    expect(
      absent([
        {
          place: "README",
          text: read("packages/renderer-core/README.md"),
          words: "| `isSvgPicture`",
        },
        { place: "EN page", text: own(en), words: "```ts check" },
        { place: "FR page", text: own(fr), words: "```ts check" },
        ...points.flatMap((point) => [
          { place: "EN page", text: own(en), words: point.en },
          { place: "FR page", text: own(fr), words: point.fr },
          ...(point.comment ? [{ place: "svg-size.ts", text: inCode, words: point.en }] : []),
        ]),
      ]),
    ).toEqual([]);
  });

  it("pictures and colours pages", () => {
    const enCore = flat(read("docs/api/renderer-core.md"));
    const frCore = flat(read("docs/fr/api/renderer-core.md"));
    const written = (source: string, rules: readonly Point[]) => {
      const inCode = docComments(readSource(source));
      return rules.flatMap((rule) => [
        { place: "EN page", text: enCore, words: rule.en },
        { place: "FR page", text: frCore, words: rule.fr },
        ...(rule.comment ? [{ place: source, text: inCode, words: rule.en }] : []),
      ]);
    };
    const onVisual = [
      {
        en: "`checkHexColor` throws `RENDERER:COLOR_INVALID` on a wrong colour in development",
        fr: "`checkHexColor` lève `RENDERER:COLOR_INVALID` sur une mauvaise couleur en développement",
      },
      {
        en: "`pictureOf` loads each picture file once for each engine, or rejects with `RENDERER:IMAGE_LOAD_FAILED`",
        fr: "`pictureOf` charge chaque fichier image une fois par moteur, ou rejette avec `RENDERER:IMAGE_LOAD_FAILED`",
      },
    ].flatMap((rule) => [
      { place: "EN visual page", text: enRules, words: rule.en },
      { place: "FR visual page", text: frRules, words: rule.fr },
    ]);

    expect(
      absent([
        ...written("packages/renderer-core/src/picture-of.ts", PICTURE_POINTS),
        ...written("packages/renderer-core/src/check-hex-color.ts", COLOUR_POINTS),
        ...onVisual,
      ]),
    ).toEqual([]);
  });
});
