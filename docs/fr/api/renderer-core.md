---
title: "@gwenjs/renderer-core"
description: "Référence API pour @gwenjs/renderer-core — contrat des plugins renderer et utilitaires."
---

# @gwenjs/renderer-core

`pnpm add @gwenjs/renderer-core`

Package de contrat pour les plugins renderer GWEN. Les types du contrat (`RendererService`, `LayerDef`, `CameraState`, `ScreenService` et les stores hôte) sont déclarés dans `@gwenjs/schema` et réexportés ici. Ce package contient aussi `LayerManager`, des utilitaires de stats, des classes d'erreur et `runConformanceTests()`.

```ts check
import type { LayerDef, RendererService } from '@gwenjs/schema'
import { RENDERER_CONTRACT_VERSION } from '@gwenjs/schema'
import type { LayerDef as CoreLayerDef, RendererService as CoreRendererService } from '@gwenjs/renderer-core'
import { RENDERER_CONTRACT_VERSION as CORE_VERSION } from '@gwenjs/renderer-core'

type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false

// le contrat est déclaré dans schema et réexporté tel quel
const layerDef: Same<LayerDef, CoreLayerDef> = true
const service: Same<RendererService, CoreRendererService> = true
const version: Same<typeof RENDERER_CONTRACT_VERSION, typeof CORE_VERSION> = true
```

## Constantes

### `RENDERER_CONTRACT_VERSION`

```ts check
import { RENDERER_CONTRACT_VERSION as real } from '@gwenjs/renderer-core'

export declare const RENDERER_CONTRACT_VERSION: 2

type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false

const same: Same<typeof RENDERER_CONTRACT_VERSION, typeof real> = true
```

La version courante du contrat renderer est **2**. Les plugins renderer doivent définir
`contractVersion = RENDERER_CONTRACT_VERSION` pour passer la validation.
`LayerManager` lève `RendererContractVersionError` (`RENDERER:CONTRACT_VERSION`)
en cas d'écart, y compris pour un renderer v1.

## defineRendererService()

```ts check
import { defineRendererService as real } from '@gwenjs/renderer-core'
import type { RendererServiceDef, RendererServiceInstance } from '@gwenjs/renderer-core'

declare function defineRendererService<Options, TExtension extends object = {}>(
  factory: (opts: Options) => RendererServiceDef<TExtension>
): (opts: Options) => RendererServiceInstance<TExtension>

const shown: typeof real = defineRendererService
const back: typeof defineRendererService = real
```

Factory ergonomique pour implémenter un `RendererService`. Gère automatiquement :
- `contractVersion: RENDERER_CONTRACT_VERSION`
- Création et mise en cache des éléments DOM par layer
- `UnknownLayerError` pour les layers non déclarés
- Câblage de `setStatsCollector` — `reportFrameTime`/`reportLayer` sont des no-ops quand les stats sont désactivées

Le generic optionnel `TExtension` permet aux plugins renderer d'exposer des méthodes supplémentaires (ex. `allocateHandle` pour les composables) sans réimplémenter le boilerplate `RendererService`.

```ts check
import { UnknownLayerError, defineRendererService } from '@gwenjs/renderer-core'
import type { LayerDef } from '@gwenjs/schema'

interface MyOptions {
  layers: Record<string, LayerDef>
}
interface HTMLOptions {
  layers: Record<string, LayerDef>
}
interface LayerEntry {
  element: HTMLElement
}
interface HTMLHandle {
  readonly key: string
}
declare function buildLayerMap(layers: Record<string, LayerDef>): Map<string, LayerEntry>
declare class HTMLHandleImpl implements HTMLHandle {
  constructor(entry: LayerEntry, key: string)
  readonly key: string
}

// Usage de base — sans extension
export const MyRenderer = defineRendererService<MyOptions>((opts) => ({
  name: 'renderer:mytech',
  layers: opts.layers,
  createElement: () => document.createElement('canvas'),
  mount({ getLayer }) { /* initialisation */ },
  unmount() { /* nettoyage */ },
  resize(w, h) { /* redimensionnement */ },
  flush({ reportFrameTime }) { reportFrameTime(/* ms */0) },
}))

// Avec extension — méthodes spécifiques au renderer typées sur le service retourné
export const HTMLRenderer = defineRendererService<
  HTMLOptions,
  { allocateHandle(layer: string, key: string): HTMLHandle }
>((opts) => {
  const layers = buildLayerMap(opts.layers)
  return {
    name: 'renderer:html',
    layers: opts.layers,
    createElement: (name) => {
      const layer = layers.get(name)
      if (layer === undefined) throw new UnknownLayerError(name, 'renderer:html')
      return layer.element
    },
    mount: () => {},
    unmount: () => { layers.forEach((l) => l.element.remove()) },
    resize: () => {},
    extension: {
      allocateHandle(layer, key) {
        const entry = layers.get(layer)
        if (entry === undefined) throw new UnknownLayerError(layer, 'renderer:html')
        return new HTMLHandleImpl(entry, key)
      },
    },
  }
})

export type HTMLRendererService = ReturnType<typeof HTMLRenderer>
// HTMLRendererService = ManagedRendererService & { allocateHandle(...): HTMLHandle }
```

**Champs de `RendererServiceDef<TExtension>`**

| Champ | Requis | Description |
|---|---|---|
| `name` | ✅ | Identifiant unique du renderer |
| `layers` | ✅ | Déclarations de layers |
| `createElement(name)` | ✅ | Crée l'élément DOM pour un layer — résultat mis en cache |
| `mount(ctx)` | ✅ | Appelé après insertion de tous les éléments |
| `unmount()` | ✅ | Doit libérer toutes les ressources |
| `resize(w, h)` | ✅ | Appelé lors du redimensionnement du viewport |
| `flush(ctx)` | Optionnel | Appelé chaque frame via `service.flush()` |
| `extension` | Optionnel | Méthodes supplémentaires fusionnées dans le service retourné |

Les propriétés du contrat (`name`, `contractVersion`, `layers`, `getLayerElement`, `mount`, `unmount`, `resize`, `setStatsCollector`, `flush`) ont toujours la priorité sur les clés homonymes dans `extension`.

## `RenderHostPlugin(options?)`

```ts check
import { RenderHostPlugin as real } from '@gwenjs/renderer-core'
import type { RenderHostOptions as RealOptions, ViewportRegion } from '@gwenjs/renderer-core'
import type { GwenPlugin } from '@gwenjs/schema'

interface RenderHostOptions {
  /** Élément dans lequel les renderers se montent. Par défaut `document.body`. */
  container?: HTMLElement | undefined
  /** Viewports enregistrés à l'installation du plugin (setup). Absent ou vide : un `main` plein écran. */
  viewports?: Record<string, ViewportRegion> | undefined
}

declare const RenderHostPlugin: (options?: RenderHostOptions) => GwenPlugin

type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
  ? true
  : false
const sameOptions: Same<RenderHostOptions, RealOptions> = true
const shown: typeof RenderHostPlugin = real
const backArgs: (options?: RealOptions) => unknown = RenderHostPlugin
```

L'hôte de rendu. Le bootstrap l'installe sous le nom `gwen:viewports`, avant `gwen:screen` et
avant tout plugin renderer ou caméra. Il fournit `viewportManager`, `cameraManager` et `layerManager`
(déclarez ceux que vous lisez dans `requires.services` ou `requires.optional`), et gère les renderers
enregistrés sur `layerManager` :

| Quoi | Quand |
|---|---|
| Enregistre l'option `viewports`, ou un `main` plein écran | installation du plugin (setup) |
| Lie la racine (`container`, sinon `document.body`) et monte chaque renderer enregistré une seule fois | `engine:init` |
| Monte aussitôt un renderer enregistré plus tard et lui envoie le dernier `resize` | `layerManager.register()` après le démarrage |
| Signale sur `engine.errors` un renderer dont `mount()` lève une erreur, le désenregistre, monte les autres | `engine:init`, ou `register()` après le démarrage |
| Appelle `renderViews(views, engine.frame.alpha)` pour chaque surface montée | chaque `engine:render` |
| Active les stats des renderers | `__GWEN_DEV__ && engine.debug` |
| Avertit une fois, `RENDERER:ROOT_NO_SIZE`, quand la racine contient des calques et a une [largeur ou hauteur de 0](/fr/rendering/screen#la-racine-a-besoin-d-une-taille) | en développement seulement, après environ 2 s à l'écran |
| Démonte chaque renderer et retire ses nœuds DOM | `engine.stop()` |

Sans `container` et sans `document` (un engine Node.js), l'hôte enregistre les viewports et ne monte rien.
`container` est un élément et ne peut pas être sérialisé : l'hôte est un plugin de bootstrap, jamais un `PluginDeclaration`.
Un projet utilisateur l'obtient depuis `@gwenjs/app`, qui ré-exporte `RenderHostPlugin` et `ScreenPlugin`.

Un renderer dont `mount()` lève une erreur ne fait pas échouer `engine.start()`. L'événement sur `engine.errors` a le
niveau `error`, la source `@gwenjs/renderer-core`, la valeur levée comme `error`, et `context.renderer` vaut le nom du
renderer. Son code est celui du `GwenError` levé, sinon `RENDERER:MOUNT_FAILED`.

Un plugin renderer n'a qu'à enregistrer son service :

```ts check
import type { GwenPluginEngine, RendererService } from '@gwenjs/schema'
import '@gwenjs/renderer-core'

declare const service: RendererService

// Dans un plugin renderer :
export const MyRendererPlugin = {
  name: 'renderer:mytech',
  setup(engine: GwenPluginEngine) {
    engine.inject('layerManager').register(service)
  },
}
```

```ts check
import type { GwenEngine } from '@gwenjs/core'
import { RenderHostPlugin, ScreenPlugin } from '@gwenjs/renderer-core'

declare const engine: GwenEngine

await engine.use(RenderHostPlugin({ container: document.getElementById('game')! }))
await engine.use(ScreenPlugin())
```

### `LayerManager`

Lu avec `engine.inject('layerManager')`. La classe n'est pas exportée : les auteurs de plugins utilisent les méthodes `LayerHost` ci-dessous (`register`, `unregister`, `has`, `setParallax`).

| Méthode | Description |
|---|---|
| `register(service)` | Valide et mémorise le renderer. Avant le premier montage, il ne monte rien. Après, le renderer est monté aussitôt et reçoit le dernier `resize`. |
| `unregister(name)` | Appelle `unmount()` et retire les nœuds DOM `data-gwen-layer="<name>:…"`. Un nom inconnu est sans effet. |
| `has(name)` | `true` quand un renderer de ce nom est enregistré. |
| `setParallax(layer, factor)` | Écrit `{ x, y }` sur le `LayerDef` déclaré par chaque renderer enregistré pour `layer`. Cet objet est partagé par tous ceux qui le détiennent. Un layer inconnu lève `GwenError` `RENDERER:UNKNOWN_LAYER` : aucun renderer enregistré ne le déclare, et l'indice liste les noms des renderers enregistrés. Un `LayerDef` gelé lève `TypeError`. |
| `resize(width, height, dpr = 1)` | Transmet les trois nombres à chaque renderer et les garde pour un renderer enregistré plus tard. Un `dpr` omis transmet `1`. Ce n'est pas une méthode de `LayerHost` : `ScreenPlugin` l'appelle. |

### `ScreenService`

Hôte `screenService`. `devicePixelRatio` vaut `1` avant tout appel à `setContainerSize`, puis le dernier `dpr` passé. `setContainerSize(width, height, dpr?)` laisse `devicePixelRatio` inchangé quand `dpr` est omis.

| Membre | Description |
|---|---|
| `devicePixelRatio` | `1` avant `setContainerSize`, puis le dernier argument `dpr`. |
| `setContainerSize(width, height, dpr?)` | Met à jour la taille du conteneur. `dpr` est optionnel. |
| `toGamePoint?(clientX, clientY, out)` | Écrit dans `out` le point du jeu sous un point de la page. Optionnel : un `screenService` à vous peut s'en passer, appelez-le donc avec `?.`. |

`toGamePoint` prend un point de la page, comme `event.clientX` et `event.clientY`. `out.x` et `out.y` sont en pixels CSS du jeu, ceux que `useScreen()` partage entre les viewports, depuis le coin en haut à gauche du jeu. `out.scaleX` et `out.scaleY` sont le ratio, en pixels du jeu par pixel de la page : `out.x = (clientX - left) * out.scaleX`, et `y` de même.

- La boîte est le canvas du renderer de surface monté. Sans surface, c'est la boîte de padding de la racine du jeu : sans bordure ni barre de défilement.
- Un côté de la boîte à moins de 1 px de celui du jeu, ou un côté de 0, a un ratio de 1.
- Sans surface, une racine `body` sans hauteur écrite a un ratio de hauteur de 1.
- Sans racine, avant le démarrage du moteur et après son arrêt, `out` reçoit le point tel que donné, avec un ratio de 1.
- Un `rotate` CSS du jeu, ou d'un élément autour de lui, n'est pas pris en charge.

Exemple : lisez `screen = engine.inject('screenService')` une fois, gardez un seul `const out = { x: 0, y: 0, scaleX: 1, scaleY: 1 }`, et appelez `screen.toGamePoint?.(event.clientX, event.clientY, out)` dans votre écouteur `pointermove`. Chaque mouvement écrit le même `out` : `out.x` et `out.y` sont le pointeur dans le jeu.

## `pictureOf(engine, ref)`

L'image d'un `AssetRef<'image'>`, pour un renderer qui dessine des pixels : `{ source, ready }`.

```ts check
import { getPictureName, pictureOf, type Picture } from '@gwenjs/renderer-core'
import type { AssetRef, GwenPluginEngine } from '@gwenjs/schema'

declare const engine: GwenPluginEngine
declare const ref: AssetRef<'image'>
declare const context: CanvasRenderingContext2D

const picture: Picture = pictureOf(engine, ref)
function draw(): void {
  if (picture.source !== undefined) context.drawImage(picture.source, 0, 0)
}
// Pour un message de votre renderer : une url `data:` est nommée en court.
export function pictureRefused(why: string): string {
  return `The picture "${getPictureName(ref)}" cannot be drawn: ${why}.`
}
```

- Tant que le fichier charge, `source` est indéfini et `ready` est en attente. C'est le même objet pour tous, rempli sur place : un renderer lit `source` quand il dessine et ne dessine rien avant. Il n'y a pas d'image d'attente.
- Deux looks, ou dix acteurs, avec une même url reçoivent le même objet, donc un seul chargement. L'url désigne le fichier : une autre `key` ne change rien, et chaque moteur a ses propres images. Une url déjà demandée passe d'abord, puis un chargement. `pictureOf` ne lit jamais le service `assets` : un plugin qui précharge des images appelle aussi `pictureOf`, il n'y a donc qu'un objet. Une image chargée autrement est chargée de nouveau par le chargeur (le cache du navigateur peut répondre).
- Une image qui ne peut pas être chargée rejette `ready` avec `RENDERER:IMAGE_LOAD_FAILED` : l'url est dans le message et l'erreur du navigateur est sa `cause`. Le moteur oublie l'url : le `pictureOf` suivant est un nouvel objet et une nouvelle requête. L'ancien objet reste en échec. Le chargeur ne réessaie jamais seul. `ready` reste rejetée et n'est pas attrapée à l'intérieur : quand aucun renderer ne la traite, le navigateur la signale, avec l'url. Un renderer ne doit pas l'avaler. Une url `data:` est nommée en court dans ces messages, voir `getPictureName(ref)`.
- Le chargeur tient le moteur faiblement et n'ouvre rien d'autre : il n'y a rien à appeler à la fin du moteur. Un chargement qui finit après le moteur ne lève rien. Après `engine.stop()`, `pictureOf` lève `CORE:ENGINE_DISPOSED`. Les textures GPU appartiennent à chaque renderer.
- `source` est toujours un `HTMLImageElement`, son alpha n'est pas multiplié.
- Une url d'une autre origine est chargée avec `crossOrigin = "anonymous"`, sinon un canvas et WebGL refuseraient ensuite ses pixels. Une url de la même origine ne reçoit aucun attribut : une image CSS du même fichier peut utiliser le même cache. Le serveur de l'autre origine doit envoyer `Access-Control-Allow-Origin`, avec `*` ou l'origine du jeu. Sans lui : `RENDERER:IMAGE_LOAD_FAILED`.
- Un SVG peut ne dire aucune taille : sa racine ne donne ni `width` ni `height` en longueur (rien, `100%`, `auto`). `pictureOf` lui donne alors la taille de son `viewBox`, arrondie, au moins 1.
- Sans `viewBox` utilisable, la taille est 300 sur 150. `source` peut alors contenir une url `data:`.
- Pour trouver un tel fichier, certaines images sont lues une seconde fois : celles de largeur naturelle 300 ou de hauteur naturelle 150 dont l'url ne désigne pas un bitmap.
- La seconde lecture utilise `fetch`. Une url `data:` est lue sans lui.
- WebKit redemande le fichier au serveur à chaque seconde lecture, quels que soient les en-têtes de cache. Chromium et Firefox ne le redemandent qu'avec `no-store`.
- Un SVG qui ne peut pas être lu ou réparé est refusé : `RENDERER:IMAGE_LOAD_FAILED`.
- Pour le réparer, écrivez `width` et `height` dans la racine du SVG, ni 300 de large ni 150 de haut. Ou autorisez le fichier dans `connect-src` et `data:` dans `img-src` de votre CSP.
- Une url sans extension dont la lecture échoue n'est pas refusée : elle reste à la taille que lui donne le navigateur.
- Une image de largeur ou de hauteur naturelle 0 est refusée aussi : `RENDERER:IMAGE_LOAD_FAILED`, sans `cause`.
- Limite connue : un SVG en UTF-16 sans taille n'est pas réparé. Il reste à 300 sur 150, sans message. Enregistrez-le en UTF-8.
- Limite connue : un `<?xml-stylesheet?>` avant la racine est perdu quand le fichier est réparé. Mettez le style dans la racine, ou écrivez une taille.
- Limite connue : dans Firefox, `drawImage` garde le rapport d'un SVG qui dit sa taille : étiré, il ne remplit pas sa boîte. Dessinez-le à sa propre taille sur un canvas, puis étirez ce canvas.

## `getPictureName(ref)`

L'url d'un `AssetRef<'image'>`, assez courte pour le message d'un renderer. L'exemple de `pictureOf` l'utilise : ``The picture "${getPictureName(ref)}" cannot be drawn.``

- Une url qui n'est pas `data:` est rendue telle quelle.
- Une url `data:` contient tout son fichier. Elle devient le type de média qu'elle dit, sans paramètre, sa longueur, et six chiffres hexadécimaux tirés de tous ses caractères : `data:image/svg+xml (1204 characters, 3f9a1c)`.
- Sans virgule, sans type, ou avec un type qui n'est pas un simple `word/word` d'au plus 100 caractères : `data: (1204 characters, 3f9a1c)`.
- La même url a le même nom à chaque démarrage et dans chaque navigateur. C'est un nom à lire, pas une clé : deux urls peuvent avoir les mêmes six chiffres.
- Il ne demande ni moteur ni DOM, et ne lève rien.

## `isSvgPicture(image)`

Dit si une image chargée est un SVG, pour un renderer qui le traite à part : il ne recopie aucune règle sur les urls.

```ts check
import { isSvgPicture, pictureOf } from '@gwenjs/renderer-core'
import type { AssetRef, GwenPluginEngine } from '@gwenjs/schema'

declare const engine: GwenPluginEngine
declare const ref: AssetRef<'image'>

export async function isVector(): Promise<boolean> {
  const picture = pictureOf(engine, ref)
  await picture.ready
  return picture.source !== undefined && isSvgPicture(picture.source)
}
```

- `true` : une adresse qui finit par `.svg`, quelle que soit la casse, avant `?` ou `#`, et une url `data:image/svg+xml`.
- `true` aussi pour une adresse qui ne dit pas son type (sans extension, ou avec une autre, comme `/badge.php`) et dont le navigateur dit, dans ses entrées `performance`, que le fichier est `image/svg+xml`.
- `false` : une adresse de bitmap, une autre url `data:`, une url `blob:` même d'un SVG, et un fichier dont le navigateur ne dit pas le type ou en dit un autre.
- Safari ne donne jamais le `contentType` d'un fichier : là, une adresse qui ne dit pas son type donne `false`.
- Appelez-la une fois l'image chargée. Elle ne garde rien : qui l'appelle à chaque frame garde la réponse.
- Elle lit le `src` de l'image : après que `pictureOf` a donné une taille à un SVG, c'est une url `data:`.
- Après 250 fichiers (le défaut de `performance`), le navigateur peut ne plus dire le type d'un nouveau.

## `forgetPicture(engine, ref)`

Le moteur retire l'url de `ref`, pour un plugin qui libère des images : le `pictureOf` suivant est un nouvel objet et un nouveau chargement.

```ts check
import { forgetPicture, pictureOf } from '@gwenjs/renderer-core'
import type { AssetRef, GwenPluginEngine } from '@gwenjs/schema'

declare const engine: GwenPluginEngine
declare const ref: AssetRef<'image'>

export function loadAgain(): Promise<void> {
  forgetPicture(engine, ref)
  return pictureOf(engine, ref).ready
}
```

- Tout se fait par url : une autre `key` avec la même url la retire. Un autre moteur garde son image.
- Il ne touche à rien d'autre : qui tient l'ancien objet garde `source` et `ready`, et un chargement en cours continue. Si l'ancien chargement échoue ensuite, la nouvelle image reste.
- Pour une url jamais demandée, ou après `engine.stop()`, il ne fait rien et ne lève rien.
- Le navigateur peut répondre au nouveau chargement depuis son propre cache.

## `checkHexColor(color)`

En développement, un texte qui n'est ni `#rgb` ni `#rrggbb` lève `RENDERER:COLOR_INVALID`, avec la couleur reçue et les deux formes. Elle sert à tous les renderers : sur une valeur d'abord typée `BoxLook` ou `HexColor`, les types ne vérifient que le `#`.

En production, elle ne fait rien et n'ajoute aucun octet au jeu.

```ts check
import { checkHexColor } from '@gwenjs/renderer-core'
import type { HexColor } from '@gwenjs/schema'

export function paint(context: CanvasRenderingContext2D, color: HexColor): void {
  checkHexColor(color)
  context.fillStyle = color
}
```

## `checkLook(composable, look)`

En développement, un mauvais nombre dans un look lève `RENDERER:LOOK_INVALID`, avec la fonction, le champ et la valeur. `composable` vaut `"useBox"` ou `"useImage"`. `look` est un look entier ou le changement d'un `set` : un champ non donné, ou `undefined`, n'est pas vérifié.

La fonction refuse `NaN`, `Infinity` et `-Infinity` dans tout nombre, un côté de `frame` ou de `repeat` nul ou négatif, et un `w` ou un `h` négatif d'une image : le message dit d'utiliser `flipX` ou `flipY`. Un `w` ou `h` à 0 est accepté sans message. Un `w` ou un `h` négatif d'une boîte, un `x` ou un `y` négatif de `frame`, et une `opacity` sous 0 ou au-dessus de 1 sont acceptés aussi.

Un renderer l'appelle avant de changer le look, pour qu'un `set` refusé ne change rien. En production, elle ne fait rien.

```ts check
import { checkLook } from '@gwenjs/renderer-core'
import type { BoxLook } from '@gwenjs/schema'

export function setBox(look: BoxLook, change: Partial<BoxLook>): BoxLook {
  checkLook('useBox', change)
  return { ...look, ...change }
}
```

## `useOwnerVisibility(caller, show, options?)`

Dit à un renderer quand dessiner une apparence ou un texte à lui. La fonction appelle `show` avec la réponse « le propriétaire est visible », tout de suite puis à chaque changement, jamais deux fois la même réponse de suite. Le propriétaire est l'acteur, le système ou la scène dont la factory appelle. « Visible » ne dit rien du cadre de la caméra.

Pas visible : tant que sa scène dort, tant que son acteur attend dans son pool, tant que le jeu le met en pause, aussi sous une scène modale. Une scène modale seule ne cache rien. Un système d'une scène est en pause pendant que sa scène entre : `show` reçoit `true`, `false`, puis `true`.

`options` vaut `{ sleepHides?: boolean }`, `true` par défaut. Passez `{ sleepHides: false }` pour une apparence posée dans un élément qui se cache déjà avec sa scène, comme un slot d'un calque HTML : le sommeil ne compte plus, donc aucune image vide ne s'affiche pendant que la scène suivante entre. Le pool et la pause comptent tout de suite, aussi pendant le sommeil. La fonction lit la pause avec [`watchPause`](./core.md#watchpause-scope-fn).

`caller` est la fonction que le jeu a appelée. Appelez `useOwnerVisibility` dans la factory. Sans scope courant, elle lève `CORE:OUTSIDE_CLEANUP_CONTEXT`, dont `composable` vaut `caller`, et `show` n'est pas appelée. Elle ne retire pas votre nœud : faites-le avec `onCleanup`.

```ts check
import { getCurrentScope } from '@gwenjs/kit'
import { useOwnerVisibility } from '@gwenjs/renderer-core'

export function useBadge(parent: HTMLElement): void {
  const badge = document.createElement('div')
  parent.append(badge)
  getCurrentScope()?.onCleanup(() => badge.remove())
  useOwnerVisibility('useBadge', (shown) => {
    badge.style.display = shown ? '' : 'none'
  })
}
```

Limites connues :

- En développement, un acteur que le jeu reprend avec `resume()` pendant qu'il attend dans son pool devient visible à un rechargement à chaud, jusqu'à sa prochaine libération, sans scène modale ouverte ou si l'acteur est sans composant.
- En développement, après un rechargement à chaud dans le pool, l'acquisition suivante peut appeler `show(true)` avant `onReset`, si l'acteur est sans composant ou si sa scène dormait au rechargement.
- Avec `sleepHides: false`, un système d'une scène reçoit quand même `false` puis `true` au réveil : sa scène le met en pause pendant qu'elle entre.

## `HUD_TEXT_STYLE`

La feuille de style d'un texte de `useHudText`, la même pour tous les renderers. L'élément du texte doit porter `data-gwen-hud`. Le sélecteur ne pèse rien : une seule règle simple du jeu l'emporte.

```ts check
import { HUD_TEXT_STYLE } from '@gwenjs/renderer-core'

export function hudText(parent: HTMLElement, text: string): HTMLElement {
  const sheet = document.createElement('style')
  sheet.textContent = HUD_TEXT_STYLE
  const node = document.createElement('div')
  node.setAttribute('data-gwen-hud', '')
  node.textContent = text
  parent.append(sheet, node)
  return node
}
```

## Interfaces

### RendererService

Contrat que chaque plugin renderer doit implémenter. Utiliser `defineRendererService` plutôt que l'implémenter manuellement.

```ts check
import type { LayerDef, RendererKind, RendererStatsCollector } from '@gwenjs/renderer-core'
import type { RendererService as Real } from '@gwenjs/renderer-core'

interface RendererService {
  readonly name: string
  readonly contractVersion: number
  readonly kind?: RendererKind
  readonly layers: Readonly<Record<string, LayerDef>>
  mount(container: HTMLElement): void
  unmount(): void
  resize(width: number, height: number, dpr: number): void
  getLayerElement(layerName: string): HTMLElement
  setStatsCollector?(collector: RendererStatsCollector): void
}

type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false

const same: Same<RendererService, Real> = true
```

### LayerDef

```ts check
import type { LayerDef as Real } from '@gwenjs/renderer-core'

interface LayerDef {
  order: number
  coordinate?: 'world' | 'screen'  // par défaut : 'screen'
  scope?: 'viewport' | 'global'    // par défaut : 'global' en screen, 'viewport' en world
  parallax?: { readonly x: number; readonly y: number }
}

type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false

const same: Same<LayerDef, Real> = true
```

| Propriété | Description |
|---|---|
| `order` | Z-index du layer. Les layers sont triés par ordre croissant. Un layer d'ordre négatif est sous les autres, sur le fond de son conteneur, et reçoit le pointeur là où rien ne le couvre. Les ordres ne comptent qu'à l'intérieur du conteneur, qui est un contexte d'empilement. |
| `coordinate` | `'screen'` (par défaut) ou `'world'`. `'screen'` = positions en pixels CSS ; `'world'` = le renderer doit projeter les coordonnées monde en espace écran. |
| `scope` | `'global'` (par défaut quand `coordinate: 'screen'`) ou `'viewport'` (par défaut quand `coordinate: 'world'`). `'viewport'` = le layer est instancié une fois par viewport et reçoit la transformation caméra correspondante. `'global'` = le layer est monté une fois pour tout l'écran (ex. HUD). |

### RendererKind

```ts check
import type { RendererKind as Real } from '@gwenjs/renderer-core'

type RendererKind = 'layers' | 'surface'

type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false

const same: Same<RendererKind, Real> = true
```

Omis sur `RendererService`, il vaut `'layers'` (un nœud DOM par layer). `'surface'`
sélectionne `SurfaceRendererService`.

### RenderView

```ts check
import type { RenderView as Real } from '@gwenjs/renderer-core'

interface RenderView {
  viewportId: string
  eye: 'left' | 'right' | 'none'
  readonly viewMatrix: Float32Array       // longueur 16, column-major, monde → vue
  readonly projectionMatrix: Float32Array // longueur 16, column-major
  readonly pixelRect: { x: number; y: number; width: number; height: number } // pixels device
}

type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false

const same: Same<RenderView, Real> = true
```

Appartient à l'appelant et réutilisée d'une frame à l'autre. `eye` reprend `XRViewData.eye`.
Les vues hors XR utilisent `'none'`.

`pixelRect` est en pixels device entiers. Avec le `screenService` de GWEN, deux viewports qui
partagent un côté partagent son pixel, et un côté à 1 finit avec le canvas, à `Math.round(size * dpr)`.

### `writeCameraViews()`

```ts check
import { writeCameraViews as real } from '@gwenjs/renderer-core'
import type { RenderView } from '@gwenjs/renderer-core'
import type { GwenPluginEngine } from '@gwenjs/schema'

declare function writeCameraViews(
  engine: Pick<GwenPluginEngine, 'tryInject' | 'frame'>,
  out: RenderView[]): number

type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false

const same: Same<typeof writeCameraViews, typeof real> = true
```

Remplit `out` depuis `CameraManager`, `ViewportManager` et les pixels écran. Retourne
le nombre de caméras actives vues, y compris les emplacements non écrits. N'alloue pas
d'objet de vue et ne remplace pas les buffers de matrices. Un `out` trop court, ou un
emplacement dont les matrices font moins de 16 éléments, est compté et laissé inchangé.
Dimensionnez `out` et les deux matrices avant de lire les emplacements. La rotation
Euler de `WorldTransform` est YXZ, écrite en matrice de vue column-major. L'aspect de
la projection vient des pixels du viewport. `Mat4` de `@gwenjs/math` n'est pas utilisé
sur cette frontière.

Les yeux XR ne sont pas copiés. `writeCameraViews` reste hors XR. Les matrices des yeux
vivent dans `getCameraStores(engine).matrices`.

La matrice de vue contient l'interpolation des deux derniers pas fixes de la caméra à
`frame.alpha`. Le zoom d'une caméra orthographique est lui aussi interpolé, et la matrice de
projection le contient. Il s'interpole comme la taille de la vue,
`z0 / (1 + (z0 / z1 - 1) * alpha)` du zoom `z0` au zoom `z1` : un point du monde tenu à la même
place à l'écran y reste. Le même zoom aux deux pas donne ce zoom, et un zoom de 0 ou moins à
l'un des deux pas n'est pas interpolé.
Un pas est une coupure, dessinée à l'état lui-même, pour une nouvelle caméra,
après un `camera:switch`, et pour une caméra orthographique qui avance de
plus d'un quart de la vue en un pas (en x par rapport à la largeur, en y par rapport à la
hauteur, en pixels CSS divisés par le `zoom` du nouveau pas).
Une coupure prend le nouveau zoom tout de suite. Un quart exact est interpolé, et une vue de taille
0 ne coupe jamais.
Une caméra peut poser `pixelPerfect` sur son `CameraState`.
Avec `pixelPerfect: true`, les x et y dessinés sont des nombres entiers.
Le zoom n'est jamais arrondi : pendant qu'il s'interpole, un point tenu peut s'écarter d'une demi-unité monde au plus.

### `writeViewportRect()`

```ts check
import { writeViewportRect as real } from '@gwenjs/renderer-core'
import type { RenderView } from '@gwenjs/renderer-core'
import type { GwenPluginEngine } from '@gwenjs/schema'

declare function writeViewportRect(
  engine: Pick<GwenPluginEngine, 'tryInject'>,
  viewportId: string,
  out: RenderView['pixelRect']): void

type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false

const same: Same<typeof writeViewportRect, typeof real> = true
```

Écrit dans `out` le `pixelRect` d'un viewport, avec ou sans caméra. `writeCameraViews` l'utilise.
Chaque côté vient de sa propre place dans la page, `x` et `x + width`, arrondie une fois : un
renderer n'arrondit rien. Avec une densité et une taille de page entières, `width` vaut
`pixels.width * dpr` de `useScreen()`. Avec un `screenService` qui n'est pas celui de GWEN, la place
vient des pixels du viewport. Un viewport inconnu, un service absent ou une page sans taille donne
des zéros. Il n'alloue rien.

### Règles d'un décor

Les trois renderers de `#gwen/backdrop` partagent ces fonctions, pour dessiner pareil. Un renderer les appelle : un jeu, non. `scale` vaut `zoom * density`, et les longueurs de l'écran sont en pixels de l'appareil.

- `writeBackdropOrigin(view, style, out)` écrit où un décor commence dans une vue : `view / 2 + (at - camera * parallax) * scale`.
- `getBackdropEdge(origin, i, size, scale)` est la ligne `i` d'une grille, un pixel entier. Les deux morceaux d'une ligne l'utilisent.
- `writeBackdropCells(view, style, cellW, cellH, columns, rows, out)` écrit les cases vues, la fin non comprise : la boîte autour d'une vue tournée, et un demi-pixel de plus. Avec `Infinity` colonnes ou lignes, il n'y a ni première ni dernière case. Rien de vu donne 0 partout.
- `getTileGridFault(grid, picture?)` rend la première faute d'une carte, en `RENDERER:TILES_INVALID`, en développement seulement. Un renderer la dit une fois par carte.
- `getBackdropTile(grid, column, row, picture)` est la tuile à dessiner, ou 0 : ce que fait la production d'une carte fausse.

`writeBackdropOrigin`, `getBackdropEdge`, `writeBackdropCells` et `getBackdropTile` n'allouent rien.

`createBackdropPainter()` dessine des décors sur un canvas 2D, pour que les renderers à canvas dessinent pareil. Il ne connaît ni moteur, ni acteur, ni renderer : un renderer lui donne chaque `Backdrop`.

Une vue tournée est dessinée droite sur un canvas à part, puis tournée d'une pièce. Les décors qui se suivent avec le même `smooth` sont tournés ensemble. Ce canvas fait 4096 pixels de côté au plus : une vue plus grande est dessinée plus petite, puis agrandie.

- `painter.chunksOf(grid, sheet, picture)` donne les cases d'une carte, dessinée par morceaux, chacun fait la première fois qu'il est vu. Sans canvas 2D, `fail` reçoit `RENDERER:CANVAS_UNAVAILABLE`, et de même pour une vue tournée.
- `painter.copiesOf(picture, repeat)` donne les cases d'une image du décor. Sur un axe nommé par `repeat` (`'x'`, `'y'`, `'both'`), il n'y a ni première ni dernière copie. Une petite image qui se répète est gardée plusieurs fois sur un même canvas. Sans canvas 2D, l'appel lève `RENDERER:CANVAS_UNAVAILABLE`.
- Appelez `chunksOf` et `copiesOf` une fois l'image chargée. Avant cela, un morceau une fois vu reste vide, et les copies de `copiesOf` ne sont jamais dessinées.
- `painter.sort(backdrops)` les trie sur place, du fond vers l'avant : `order`, puis `rank`. Appelez-le quand l'un est ajouté et quand un `order` change.
- `painter.beginPicture()` : appelez-le une fois avant chaque image. Au-delà de sa limite de mémoire, il rend les morceaux vus il y a le plus longtemps, jamais un de la dernière image. Quand la caméra ne tourne plus, il rend aussi le canvas de la vue tournée.
- `painter.draw(context, view, backdrops)` les dessine, le premier au fond. `fail` peut être appelé à chaque image tant que le navigateur refuse : signalez l'échec une fois.
- `cells.free()` rend les morceaux d'une carte, ou le canvas de `copiesOf`. Appelez-le quand son décor part.
- Appelez `painter.end()` quand le renderer s'arrête : il rend les morceaux de toutes les cartes et le canvas d'une caméra qui tourne. Les cases de `copiesOf` demandent encore `free()`.

### Un renderer qui utilise le peintre

```ts check
import { createBackdropPainter, type Backdrop, type BackdropView } from '@gwenjs/renderer-core'
import type { TileGrid } from '@gwenjs/schema'

export function mapRenderer(context: CanvasRenderingContext2D, grid: TileGrid, sheet: HTMLImageElement) {
  const painter = createBackdropPainter()
  const ref = { kind: 'image', key: 'sheet', url: sheet.src } as const
  const cells = painter.chunksOf(grid, sheet, { ref, width: sheet.width, height: sheet.height })
  const fail = (error: unknown) => console.error(error)
  const backdrops: Backdrop[] = [{ rank: 0, smooth: false, style: {}, present: true, cells, fail }]
  painter.sort(backdrops)
  const render = (view: BackdropView) => {
    painter.beginPicture()
    painter.draw(context, view, backdrops)
  }
  return { render, stop: () => painter.end() }
}
```

### `createCanvasWatch()`

Quand le processus graphique du navigateur s'arrête puis repart, chaque canvas gardé est vide, sans erreur. `createCanvasWatch(onEmptied)` appelle `onEmptied` une fois pour chaque perte, quand le navigateur peut de nouveau dessiner. Là, un renderer de pixels fait trois choses :

1. Il oublie tous les canvas qu'il garde.
2. Il fait de NOUVEAUX canvas : dans WebKit, un canvas perdu sur lequel on redessine montre de fausses couleurs.
3. Il redessine.

`watch.stop()` arrête les appels. Toutes les surveillances d'une page partagent un canvas d'un pixel, fait par la première et rendu par le dernier `stop`.

Le navigateur peut refuser ce canvas, ou le donner déjà perdu. La page le redemande alors, 8 demandes au plus : la deuxième tout de suite, puis après 1, 2, 4, 8, 16 et 32 s. Un minuteur ne tourne que pendant que le navigateur refuse, et il ne demande rien : il finit l'attente. La demande part quand `createCanvasWatch` est appelé, ou quand un painter garde un canvas, ou commence une image alors qu'il en garde un : une surveillance sans painter ne demande qu'à `createCanvasWatch`. Un canvas obtenu après un refus appelle `onEmptied` une fois, dans une microtâche : jusque-là, rien n'était surveillé.

`createBackdropPainter(onEmptied)` le fait pour ses propres canvas : il oublie ses morceaux, ses copies et le canvas d'une vue tournée, puis appelle `onEmptied`, où le renderer redessine. Les cases que le renderer tient restent valables. Les copies sont refaites quand elles sont de nouveau vues : si le navigateur refuse alors le canvas, `fail` reçoit `RENDERER:CANVAS_UNAVAILABLE`, et l'image suivante réessaie.

Limites :

- Firefox : non prouvé. Il est surveillé comme Chromium, mais aucune perte de son processus graphique n'a pu être provoquée.
- Une perte pendant que la page est cachée est signalée quand la page est vue de nouveau, mesuré dans Chromium ; non prouvé dans WebKit.
- WebKit : le témoin est un contexte WebGL. Une page qui a trop de contextes peut le jeter : il est refait une fois, quand un canvas est de nouveau gardé. Jeté encore avant une perte, il ne dit plus rien. Si le navigateur refuse le nouveau, il est redemandé après 1 s, puis comme ci-dessus. Une page qui ne donne jamais de WebGL n'est jamais prévenue.

### `createCanvasBox()`

```ts check
import { createCanvasBox as real } from '@gwenjs/renderer-core'
import type { CanvasBox as Real } from '@gwenjs/renderer-core'

interface CanvasBox {
  resize(width: number, height: number, density: number): void
  beginPicture(): void
  endX(side: number): number
  endY(side: number): number
  stop(): void
}

declare function createCanvasBox(
  canvas: HTMLCanvasElement,
  onPixels?: (width: number, height: number) => void): CanvasBox

type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false

const same: Same<typeof createCanvasBox, typeof real> = true
const sameBox: Same<CanvasBox, Real> = true
```

La taille et les pixels du canvas d'un renderer qui dessine des pixels. Le canvas prend la boîte de
son élément, avec un pixel pour chaque pixel de l'écran. Dans un élément de hauteur ou de largeur 0,
ce côté prend la taille du jeu. Un canvas enfant de `body` prend la hauteur du jeu tant que `body`
n'écrit aucune hauteur, quel que soit le contenu de `body`. Un jeu qui a sa propre taille, étiré par
la page, garde son nombre de pixels.

```ts check
import { createCanvasBox, RENDERER_CONTRACT_VERSION } from '@gwenjs/renderer-core'
import type { CanvasBox, SurfaceRendererService } from '@gwenjs/renderer-core'

export function squareRenderer(): SurfaceRendererService {
  const canvas = document.createElement('canvas')
  const context = canvas.getContext('2d')
  let box: CanvasBox | undefined
  return {
    name: 'renderer:squares',
    contractVersion: RENDERER_CONTRACT_VERSION,
    kind: 'surface',
    layers: { world: { order: 0, coordinate: 'world' } },
    getLayerElement: () => canvas,
    mount(container) {
      container.appendChild(canvas)
      box = createCanvasBox(canvas)
    },
    unmount() {
      box?.stop()
      canvas.remove()
    },
    resize: (width, height, density) => box?.resize(width, height, density),
    renderViews(views) {
      if (box === undefined || context === null) return
      // Une fois par image, avant le premier viewport.
      box.beginPicture()
      context.clearRect(0, 0, canvas.width, canvas.height)
      for (const { pixelRect: { x, y, width, height } } of views) {
        context.fillRect(x, y, box.endX(x + width) - x, box.endY(y + height) - y)
      }
    },
  }
}
```

- `resize(width, height, density)` : appelez-la depuis le `resize` du renderer. Elle écrit le CSS du
  canvas et ses pixels, arrondis depuis les trois nombres.
- `beginPicture()` : appelez-la une fois par image, avant le premier viewport, pas une fois par
  viewport. À la première image après chaque `resize`, même quand la taille revient aux mêmes
  nombres, elle demande au navigateur de compter la boîte, puis donne au canvas le dernier compte.
  Sans `resize` avant, elle ne fait rien. La demande ne part jamais dans `resize` : gwen peut
  l'appeler dans un `ResizeObserver`, et le navigateur signale alors une erreur de la fenêtre.
- Le compte sert quand il est à moins de `density / 2 + 1.5` pixels de la taille arrondie sur chaque
  côté. Sinon le canvas a la taille arrondie.
- Sans `ResizeObserver`, ou avec un navigateur qui ne compte pas les pixels (Safari), le canvas a la
  taille arrondie. Il n'y a pas d'erreur.
- Un compte avec un côté à 0, sur un canvas caché, est ignoré dès son arrivée : le compte d'avant
  reste.
- `onPixels(width, height)` n'est appelée que quand le nombre de pixels change, car le canvas n'est
  écrit qu'à ce moment : une écriture efface l'image. three.js en a besoin pour `setSize`.
- `endX(side)` et `endY(side)` : `side` vaut `x + width` ou `y + height` d'un `pixelRect`. Le
  résultat est en pixels du canvas : son dernier pour le viewport qui finit avec le jeu, sinon
  `side`. Elles n'allouent rien.
- `stop()` : rien n'observe le canvas, et rien ne l'écrit. Un second appel ne fait rien.

### `readCameraPose()`

```ts check
import { readCameraPose as real } from '@gwenjs/renderer-core'
import type { CameraPose as Real, CameraState } from '@gwenjs/renderer-core'
import type { GwenPluginEngine } from '@gwenjs/schema'

type CameraPose = readonly [number, number, number, number, number, number, number] // x y z, euler x y z, puis le zoom

declare function readCameraPose(
  engine: Pick<GwenPluginEngine, 'tryInject' | 'frame'>,
  camera: CameraState): CameraPose

type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false

const same: Same<typeof readCameraPose, typeof real> = true
const sameTuple: Same<CameraPose, Real> = true
```

La pose avec laquelle `camera` est dessinée dans ce rendu, pour un renderer qui veut la pose et
non les matrices. Elle renvoie une `CameraPose` : celle que contient la matrice de vue de
`writeCameraViews`, interpolation, coupure et pixels entiers compris, cherchée par
`camera.viewportId`. Hors d'un rendu, sans pas fixe ou sans magasin de caméras, c'est l'état
lui-même. Elle ne lève jamais.
Sa 7e valeur est le zoom dessiné, 1 pour une caméra perspective.
L'appel suivant réutilise le tuple. Copiez ce que vous gardez.

### `screenToWorld()` {#screentoworld}

```ts check
import { screenToWorld as real } from '@gwenjs/renderer-core'
import type { Vec3 } from '@gwenjs/math'

declare function screenToWorld(
  x: number,
  y: number,
  viewportId?: string): Vec3

type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false

const same: Same<typeof screenToWorld, typeof real> = true
```

Le point du monde sous un point du jeu, sur une caméra orthographique. `x`, `y`, `viewportId` et le
choix de la caméra sont ceux de `screenToRay()`, plus bas. Le y du monde descend à l'écran.

Une caméra tournée autour de z est prise en compte, et `z` est alors le z de la caméra. Sur une
caméra tournée autour de x ou y, le point est sur le plan de la caméra et `z` n'est pas son `z` :
utilisez `screenToRay`. À un zoom de 0, que `setZoom()` accepte, le point est la place de la
caméra, et de même pour l'`origin` de `screenToRay()`.

Il lève `GwenContextError` hors d'un contexte moteur, `UnavailableCameraError`
(`RENDERER:UNAVAILABLE_CAMERA`) quand aucun viewport enregistré demandé n'a de caméra active, et
`ScreenToWorldPerspectiveError` (`RENDERER:SCREEN_TO_WORLD_PERSPECTIVE`) sur une caméra
perspective.

Hors d'un rendu, la caméra d'une scène répond dès son premier `onUpdate`. Une caméra créée depuis le
dernier pas compte. Une caméra détruite, endormie ou inactive ne compte pas. La réponse est ce que
le prochain pas dessine quand rien ne bouge : ni chemin, ni secousse, ni cible qui bouge, ni suivi
avec un `lerp` inférieur à 1. Entre deux pas, une image peut encore montrer la caméra partie, alors
que l'appel n'en trouve aucune.

### `screenToRay()` {#screentoray}

```ts check
import { screenToRay as real } from '@gwenjs/renderer-core'
import type { Vec3 } from '@gwenjs/math'

declare function screenToRay(
  x: number,
  y: number,
  viewportId?: string): { origin: Vec3; direction: Vec3 }

type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false

const same: Same<typeof screenToRay, typeof real> = true
```

Le rayon du monde sous un point du jeu, pour une caméra perspective ou orthographique. `x` et `y`
sont des pixels CSS du jeu depuis son coin haut gauche, comme les donnent `@gwenjs/input` et
`toGamePoint` : l'origine du viewport est soustraite pour vous.

Avec `viewportId`, ce viewport répond, même pour un point hors de lui. Sans, c'est le viewport sous
le point qui a une caméra active, celui dessiné au-dessus s'il y en a plusieurs. Un viewport
contient ses bords gauche et haut, pas ses bords droit et bas. Quand aucun ne contient le point, la
caméra active de plus haute priorité répond.

`origin` est la place d'une caméra perspective, et un point du plan d'une caméra orthographique.
`direction` est de longueur 1. Les deux suivent la pose avec laquelle la caméra est dessinée, telle
que la donne `readCameraPose()`. En 3D, passez-les à
`usePhysics3D().castRay(origin, direction, maxDist)`.

Le y du monde monte à l'écran avec une caméra perspective et descend avec une orthographique : non
tournée, un point de la moitié haute donne `direction.y > 0` en perspective, et un `origin.y` sous
celui de la caméra en orthographique.

Il lève `GwenContextError` hors d'un contexte moteur, et `UnavailableCameraError`
(`RENDERER:UNAVAILABLE_CAMERA`) quand aucun viewport enregistré demandé n'a de caméra active.

Hors d'un rendu, la caméra d'une scène répond dès son premier `onUpdate`. Une caméra créée depuis le
dernier pas compte. Une caméra détruite, endormie ou inactive ne compte pas. La réponse est ce que
le prochain pas dessine quand rien ne bouge : ni chemin, ni secousse, ni cible qui bouge, ni suivi
avec un `lerp` inférieur à 1. Entre deux pas, une image peut encore montrer la caméra partie, alors
que l'appel n'en trouve aucune.

### ManagedRendererService

`RendererService` complet retourné par `defineRendererService`, avec une méthode `flush()` supplémentaire à appeler depuis le hook `onRender` du plugin.

## Sauvegarde

### `indexedDbStorage()`

Renvoie un [`SaveStorage`](/fr/api/schema#savestorage) qui garde un texte par emplacement dans IndexedDB, la base du navigateur. Dans un navigateur, `useSave` en utilise un tout seul, sans plugin. Un plugin à vous fournit `saveStorage` :

```ts check
import { definePlugin } from '@gwenjs/kit/plugin'
import { indexedDbStorage } from '@gwenjs/renderer-core'

export const SaveStoragePlugin = definePlugin({ provides: ['saveStorage'] }, () => ({
  name: 'my-game:save-storage',
  setup(engine) {
    engine.provide('saveStorage', indexedDbStorage())
  },
}))
```

Créer le stockage n'ouvre rien. Sans `indexedDB` (Node, rendu serveur), chaque appel rejette avec la `ReferenceError` de la plateforme.

`write` se résout quand le texte est validé. Une écriture qui échoue ou qui est coupée rejette et laisse le dernier texte.

Tous les jeux d'une même origine web partagent la base. Deux jeux sur la même origine ont besoin de deux noms d'emplacement.

## Caméra et viewports

> Pour un guide utilisateur sur la déclaration et la gestion des viewports, voir **[Viewports](/fr/rendering/viewports)**.

Ces types, interfaces et composables sont partagés entre les plugins renderer et les systèmes qui ont besoin de la caméra. Les plugins renderer lisent `CameraState` à chaque frame pour projeter le monde ; le code de jeu écrit des `ViewportRegion` pour déclarer les régions d'écran.

### Types

#### `ViewportRegion`

```ts check
import type { ViewportRegion as Real } from '@gwenjs/renderer-core'

interface ViewportRegion {
  x: number       // bord gauche [0–1]
  y: number       // bord haut   [0–1]
  width: number   // [0–1]
  height: number  // [0–1]
}

declare const real: Real
const shown: ViewportRegion = real
declare const own: ViewportRegion
const back: Real = own
```

Région d'écran normalisée. `{ x: 0, y: 0, width: 1, height: 1 }` = plein écran,
`{ x: 0, y: 0, width: 0.5, height: 1 }` = moitié gauche.

#### `ViewportContext`

```ts check
import type { ViewportContext as Real, ViewportRegion } from '@gwenjs/renderer-core'

interface ViewportContext {
  id: string              // ex. 'main', 'p1', 'minimap'
  region: ViewportRegion
}

declare const real: Real
const shown: ViewportContext = real
declare const own: ViewportContext
const back: Real = own
```

Un viewport enregistré — son id et sa région d'écran courante. Retourné par
`ViewportManager.get()` et `ViewportManager.getAll()`.

#### `WorldTransform`

```ts check
import type { WorldTransform as Real } from '@gwenjs/renderer-core'
import type { Vec3Like } from '@gwenjs/schema'

interface WorldTransform {
  position: Vec3Like   // position dans l'espace monde
  rotation: Vec3Like   // angles d'Euler en radians. Caméras 2D : seul z est utilisé.
}

declare const real: Real
const shown: WorldTransform = real
declare const own: WorldTransform
const back: Real = own
```

Position et orientation d'une caméra dans l'espace monde.

#### `CameraProjection`

```ts check
import type { CameraProjection as Real } from '@gwenjs/renderer-core'

type CameraProjection =
  | { type: 'orthographic'; zoom: number; near: number; far: number }
  | { type: 'perspective';  fov: number;  near: number; far: number }

declare const real: Real
const shown: CameraProjection = real
declare const own: CameraProjection
const back: Real = own
```

Comment le monde est projeté sur l'écran. `aspect` est toujours dérivé des dimensions
pixel du viewport au moment du rendu — jamais stocké ici.

| Champ | Orthographique | Perspective |
|---|---|---|
| `zoom` | Pixels par unité monde. `1` dessine une unité monde sur un pixel, `2` la dessine sur deux pixels | — |
| `fov` | — | FOV vertical en radians |
| `near` | Plan de découpe proche (défaut `-1`) | Plan de découpe proche (défaut `0.1`) |
| `far` | Plan de découpe loin (défaut `1`) | Plan de découpe loin (défaut `1000`) |

#### `CameraState`

```ts check
import type { CameraState as Real, WorldTransform, CameraProjection } from '@gwenjs/renderer-core'

interface CameraState {
  worldTransform: WorldTransform
  projection: CameraProjection
  viewportId: string   // viewport auquel cette caméra est liée
  active: boolean
  priority: number     // la plus haute priorité gagne quand plusieurs caméras ciblent le même viewport
  pixelPerfect?: boolean // dessinée à des x et y entiers
}

declare const real: Real
const shown: CameraState = real
declare const own: CameraState
const back: Real = own
```

L'état complet de la caméra pour un viewport. Écrit par `CameraSystem` (camera-core)
au début de chaque frame et lu par les plugins renderer.

---

### `ViewportManager`

Registre des régions d'écran nommées. Émet des hooks engine quand des viewports sont ajoutés,
redimensionnés ou supprimés.

```ts check
import type { ViewportManager as Real, ViewportContext, ViewportRegion } from '@gwenjs/renderer-core'

interface ViewportManager {
  set(id: string, region: ViewportRegion): void
  remove(id: string): void
  get(id: string): ViewportContext | undefined
  getAll(): ReadonlyMap<string, ViewportContext>
}

declare const real: Real
const shown: ViewportManager = real
declare const own: ViewportManager
const back: Real = own
```

| Méthode | Description |
|---|---|
| `set(id, region)` | Enregistre ou met à jour un viewport. Émet `viewport:add` au premier appel, `viewport:resize` lors d'une mise à jour. |
| `remove(id)` | Supprime un viewport. Émet `viewport:remove`. No-op pour les ids inconnus. |
| `get(id)` | Lit le contexte d'un viewport, ou `undefined` s'il n'est pas enregistré. |
| `getAll()` | Tous les viewports enregistrés. La map retournée est live — ne pas muter. |

Appeler `set()` sur un id déjà enregistré (un viewport déclaré, ou `main`) émet `viewport:resize` et remplace sa région ; un id nouveau émet `viewport:add`.

#### `useViewportManager()`

```ts check
import { useViewportManager as real, type ViewportManager } from '@gwenjs/renderer-core'

declare function useViewportManager(): ViewportManager

const shown: typeof useViewportManager = real
const back: typeof real = useViewportManager
```

Composable pour accéder au `ViewportManager` partagé. À appeler dans `defineSystem`,
`defineActor`, ou les fonctions de setup `defineScene`.

Fourni par `gwen:viewports`. Déclarez `viewportManager` dans `requires.services`
ou `requires.optional`.

```ts check
import { useViewportManager } from '@gwenjs/renderer-core'
import { defineSystem, onUpdate } from '@gwenjs/core/system'

declare const player2Joined: boolean

const ViewportSetupSystem = defineSystem('ViewportSetupSystem', () => {
  const viewports = useViewportManager()
  // déjà enregistré : déclaré, ou le plein écran par défaut
  const main = viewports.get('main')
})

// Exemple split-screen dynamique
const SplitScreenSystem = defineSystem('SplitScreenSystem', () => {
  const viewports = useViewportManager()
  onUpdate(() => {
    if (player2Joined) {
      viewports.set('p1', { x: 0,   y: 0, width: 0.5, height: 1 })
      viewports.set('p2', { x: 0.5, y: 0, width: 0.5, height: 1 })
      viewports.remove('main')
    }
  })
})
```

#### Lire le manager dans un plugin

```ts check
import { definePlugin } from '@gwenjs/kit/plugin'

export const MyRendererPlugin = definePlugin(() => ({
  name: 'renderer:my',
  requires: { services: ['viewportManager'] },
  setup(engine) {
    const viewports = engine.inject('viewportManager')
    for (const viewport of viewports.getAll().values()) {
      console.log(viewport.id, viewport.region)
    }
  },
}))
```

Utilisez `engine.inject('viewportManager')` dans `setup(engine)` d'un `definePlugin`, pas dans les systèmes ou acteurs.
`RenderHostPlugin` fournit le service ; rien ne le crée à la demande.

#### Hooks viewport

Déclarés sur `GwenRuntimeHooks` par `@gwenjs/renderer-core` :

| Hook | Payload | Quand |
|---|---|---|
| `viewport:add` | `{ id: string, region: ViewportRegion }` | Nouveau viewport enregistré |
| `viewport:resize` | `{ id: string, region: ViewportRegion }` | Région d'un viewport existant mise à jour |
| `viewport:remove` | `{ id: string }` | Viewport supprimé |

```ts check
import type { GwenEngine } from '@gwenjs/core'

declare const engine: GwenEngine

engine.hooks.hook('viewport:add', ({ id, region }) => {
  console.log(`viewport "${id}" ajouté`, region)
})
```

---

### `CameraManager`

Store d'état caméra par frame. Écrit par `CameraSystem` au début de chaque frame ;
lu par les plugins renderer pendant le rendu.

```ts check
import type { CameraManager as Real, CameraState } from '@gwenjs/renderer-core'

interface CameraManager {
  set(viewportId: string, state: CameraState): void
  get(viewportId: string): CameraState | undefined
  getAll(): ReadonlyMap<string, CameraState>
  clearFrame(): void
}

declare const real: Real
const shown: CameraManager = real
declare const own: CameraManager
const back: Real = own
```

| Méthode | Description |
|---|---|
| `set(viewportId, state)` | Écrit l'état caméra. Ignoré si un état existant a une priorité strictement supérieure. |
| `get(viewportId)` | Lit l'état actif de la caméra pour un viewport, ou `undefined` si aucun. |
| `getAll()` | Tous les états courants. Map live — ne pas muter. |
| `clearFrame()` | Efface tous les états. Appelé par `CameraSystem` avant d'écrire les nouveaux états. |

Du début d'un pas au passage de `CameraSystem`, `get()` et `getAll()` donnent les caméras de ce pas, y
compris une caméra créée dans `onUpdate`. À tout autre moment, ils donnent celles du dernier pas ou de
la dernière image.

#### `useCameraManager()`

```ts check
import { useCameraManager as real, type CameraManager } from '@gwenjs/renderer-core'

declare function useCameraManager(): CameraManager

const shown: typeof useCameraManager = real
const back: typeof real = useCameraManager
```

Composable pour accéder au `CameraManager` partagé. À appeler dans `defineSystem`,
`defineActor`, ou les fonctions de setup `defineScene`.

Fourni par `gwen:viewports`. Déclarez `cameraManager` dans `requires.services`
ou `requires.optional`.

```ts check
import { useCameraManager } from '@gwenjs/renderer-core'
import { defineSystem, onRender } from '@gwenjs/core/system'

const MyRenderSystem = defineSystem('MyRenderSystem', () => {
  const cameras = useCameraManager()
  onRender(() => {
    const state = cameras.get('main')
    if (state?.active) {
      const { position, rotation } = state.worldTransform
      // appliquer au renderer…
    }
  })
})
```

#### Lire le manager dans un plugin

```ts check
import { definePlugin } from '@gwenjs/kit/plugin'

export const MyCameraPlugin = definePlugin(() => ({
  name: 'renderer:my-camera',
  requires: { services: ['cameraManager'] },
  setup(engine) {
    const cameras = engine.inject('cameraManager')
    // cameras est maintenant accessible via useCameraManager() dans les systèmes/acteurs
  },
}))
```

Utilisez `engine.inject('cameraManager')` dans `setup(engine)` d'un `definePlugin`, pas dans les systèmes ou acteurs.
Déclarez `cameraManager` dans `requires.services` ou `requires.optional`.

Un plugin ou un jeu qui écrit le store à la main dessine un nouveau niveau avec une coupe : après `cameraManager.set` pour un autre niveau, émettez `camera:switch`. Sans lui, la première image peut montrer l'ancienne caméra, ou la vue glisse.

---

## Codes d'erreur

```ts check
import { RendererErrorCodes as Real } from '@gwenjs/renderer-core'

const RendererErrorCodes = {
  ALREADY_REGISTERED:          'RENDERER:ALREADY_REGISTERED',
  CONTRACT_VERSION:            'RENDERER:CONTRACT_VERSION',
  UNKNOWN_LAYER:               'RENDERER:UNKNOWN_LAYER',
  LAYER_ORDER_CONFLICT:        'RENDERER:LAYER_ORDER_CONFLICT',
  MISSING_LAYER:               'RENDERER:MISSING_LAYER',
  SURFACE_INVALID:             'RENDERER:SURFACE_INVALID',
  UNAVAILABLE_CAMERA:          'RENDERER:UNAVAILABLE_CAMERA',
  SCREEN_TO_WORLD_PERSPECTIVE: 'RENDERER:SCREEN_TO_WORLD_PERSPECTIVE',
  MOUNT_FAILED:               'RENDERER:MOUNT_FAILED',
  CONFORMANCE_FAILED:         'RENDERER:CONFORMANCE_FAILED',
  IMAGE_LOAD_FAILED:          'RENDERER:IMAGE_LOAD_FAILED',
  COLOR_INVALID:              'RENDERER:COLOR_INVALID',
  LOOK_INVALID:               'RENDERER:LOOK_INVALID',
  TILES_INVALID:              'RENDERER:TILES_INVALID',
  CANVAS_UNAVAILABLE:         'RENDERER:CANVAS_UNAVAILABLE',
} as const

const shown: typeof Real = RendererErrorCodes
const back: typeof RendererErrorCodes = Real
```

| Code | Déclencheur |
|---|---|
| `ALREADY_REGISTERED` | Deux plugins avec le même `name` enregistrés |
| `CONTRACT_VERSION` | Version du contrat incompatible |
| `UNKNOWN_LAYER` | `getLayerElement()` appelé avec un layer non déclaré |
| `LAYER_ORDER_CONFLICT` | Deux layers avec le même `order` — warning uniquement |
| `MISSING_LAYER` | Layer déclaré mais élément DOM manquant |
| `MOUNT_FAILED` | `mount()` d'un renderer lève une erreur : l'hôte la signale sur `engine.errors` et désenregistre ce renderer |

## Stats (dev uniquement)

La collecte de stats est désactivée par défaut. L'hôte de rendu l'active quand l'engine tourne en mode dev/debug. Lisez l'instantané avec `engine.inject('layerManager').getStats()`.

```ts check
import type { LayerHost } from '@gwenjs/schema'
import type { RendererStats } from '@gwenjs/renderer-core'

declare const manager: LayerHost

const stats: RendererStats = manager.getStats()
// temps de frame d'un renderer, en ms, pour cette frame
const frameTimeMs: number | undefined = stats.renderers['renderer:canvas']?.frameTimeMs
// total de draw calls de tous les renderers pour la frame courante
const totalDrawCalls: number = stats.totalDrawCalls
// draw calls d'une frame dans le ring buffer de 60 frames
const frameDrawCalls: number | undefined = stats.history.drawCalls[0]
```

## Utilitaires de test

```ts check
import { expect, it } from 'vitest'
import type { RendererService } from '@gwenjs/renderer-core'
import { runConformanceTests } from '@gwenjs/renderer-core/testing'

declare const myService: RendererService

it('satisfait le contrat RendererService', () => {
  expect(() => runConformanceTests(myService)).not.toThrow()
})
```

`runConformanceTests` valide la forme statique du service sans appeler `mount()` ni `unmount()`. Lance une erreur descriptive à la première violation trouvée.

`runSurfaceConformance(service, { dpr? })` étend `runConformanceTests` pour un `SurfaceRendererService`. Elle exige un DOM et aucun moteur. Elle vérifie `kind`, une seule couche monde et la propriété du canvas. Elle exécute `mount()`, `resize(320, 180, dpr)` et `unmount()` deux fois : le second `mount()` doit donner un nouveau canvas connecté et le premier reste déconnecté. Un second `unmount()` de suite ne doit pas lancer d'erreur. `renderViews` avec 0, 1 et 2 vues, appelé après le démontage, ne doit pas lancer d'erreur ni laisser de canvas connecté. `dpr` vaut `2` par défaut et doit être un nombre fini positif. Chaque échec est une erreur `RENDERER:CONFORMANCE_FAILED` qui nomme `runSurfaceConformance`.

`runSurfacePluginConformance({ plugin, serviceKey, createEngine? })` vérifie un plugin de renderer de surface sur l'hôte de rendu réel. `plugin` construit un nouveau plugin à chaque appel et `serviceKey` est la clé sous laquelle il fournit son `SurfaceRendererService`. La suite ouvre trois moteurs réels (`createEngine` remplace `createRealEngine({ variant: 'light', maxEntities: 64, physicsHz: 60 })`), installe `RenderHostPlugin` et `ScreenPlugin` avec un `MockSizeProvider` sur chacun, puis les libère. Elle compte les appels à `renderViews` et vérifie : un canvas connecté après le démarrage ; un appel par `engine:render` avec 0, 1 et 2 vues et `alpha === engine.frame.alpha` ; la taille du canvas suit `round(css * dpr)` après un changement de taille ; `engine.stop()` déconnecte le canvas, retire la couche et arrête tous les appels ; deux moteurs gardent deux canvas et le second continue de rendre quand le premier s'arrête ; un plugin installé après le démarrage est monté aussitôt. Tout événement `level: "error"` sur `engine.errors` fait échouer le passage, et la suite avance des frames de `1/120` s. Elle rejette `RENDERER:CONFORMANCE_FAILED` en nommant `runSurfacePluginConformance`. Lancez à côté les vérifications génériques de `@gwenjs/plugin-conformance`.

`runCameraProviderConformance(engine, { viewportId, dt? })` vérifie que le fournisseur de caméra de `viewportId` a écrit l'état au plus tard dans `engine:after-update`, et que cet état est encore présent dans `engine:render`. `dt` vaut `1 / 60` par défaut. Sans `cameraManager`, si l'écriture est absente ou tardive, ou si l'état est effacé avant `engine:render`, la vérification rejette `RENDERER:CONFORMANCE_FAILED`. Lancez-la sur un moteur non démarré, ou passez un `dt` d'au moins un pas fixe.
