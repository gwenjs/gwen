---
title: "@gwenjs/schema"
description: "Référence API pour @gwenjs/schema."
---

# @gwenjs/schema

`pnpm add @gwenjs/schema`

Définitions de types partagées pour GWEN. Principalement utilisé en interne et par les auteurs de plugins. Fournit des types unifiés pour les composants, systèmes et hooks.

## Définitions de type

### GwenHookHandler

**Signature:**
```ts check
import type { GwenHookHandler as Engine } from "@gwenjs/schema"

type GwenHookHandler = (...args: readonly unknown[]) => unknown

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false
export const same: Equal<GwenHookHandler, Engine> = true
```

**Description.** Gestionnaire de hook générique. Les arguments sont un `readonly unknown[]`. Le type de retour est `unknown`.

### DeepPartial\<T\>

**Signature:**
```ts check
import type { DeepPartial as Engine } from "@gwenjs/schema"

type DeepPartial<T> = T extends object
  ? {
      [P in keyof T]?: DeepPartial<T[P]>;
    }
  : T

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false
type Probe = { a: { b: number }; c: string[]; d: string }
export const same: Equal<DeepPartial<Probe>, Engine<Probe>> = true
```

**Description.** Quand `T` est un objet, chaque propriété est optionnelle et elle-même un `DeepPartial`. Sinon le type est `T`.

La configuration utilisateur est `GwenUserConfig` dans `@gwenjs/app` et `resolveGwenConfig` dans `@gwenjs/app/resolve`. Voir `### ResolvedGwenConfig` dans `docs/fr/api/app.md`. Le tableau des champs est `## Référence de configuration` dans `docs/fr/essentials/engine.md`.

### GwenServiceKey

**Signature :**
```ts check
import type { GwenProvides, GwenServiceKey as Engine } from "@gwenjs/schema"

type GwenServiceKey = keyof GwenProvides & string

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false
export const same: Equal<GwenServiceKey, Engine> = true
```

**Description.** Une clé de `GwenProvides`. Les clés de service n'ont pas de règle de nom, sauf le préfixe réservé `renderer:<name>`. Seule une valeur `RendererService` peut utiliser ce préfixe. Rien ne vérifie encore ce préfixe.

### GwenEngineServices

**Signature :**
```ts check
import type { GwenEngineServiceKey as EngineKey, GwenEngineServices as Engine } from "@gwenjs/schema"
import type { GwenIntrospection, IGwenLogger } from "@gwenjs/schema"
import type { TransformReader2D, TransformReader3D } from "@gwenjs/schema"

interface GwenEngineServices {
  logger: IGwenLogger
  'transform:2d': TransformReader2D
  'transform:3d': TransformReader3D
  introspection: GwenIntrospection
}
type GwenEngineServiceKey = keyof GwenEngineServices & string

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false
// The engine also holds the keys merged elsewhere: compare it without them.
type Merged = "errors" | "memory" | "scenes" | "wasm:bridge"
export const same: Equal<Omit<Engine, Merged>, GwenEngineServices> = true
export const keys: Equal<Exclude<EngineKey, Merged>, GwenEngineServiceKey> = true
```

**Description.** Les services que le moteur enregistre lui-même. `GwenProvides` étend cette interface : chaque clé est donc aussi un `GwenServiceKey`. Un plugin n'en déclare jamais dans `provides`. `GwenPluginServiceKey` est chaque `GwenServiceKey` qui n'est pas un `GwenEngineServiceKey`. `@gwenjs/core` ajoute `errors`, `wasm:bridge` et `memory` par fusion de déclaration. Seuls les paquets du framework l'augmentent :

```ts check
import type { EngineErrorBus } from "@gwenjs/schema"

declare module "@gwenjs/schema" {
  interface GwenEngineServices {
    errors: EngineErrorBus
  }
}
```

Un plugin qui augmente `GwenEngineServices` reçoit `AUGMENT_TARGET` de `@gwenjs/plugin-conformance`. Un plugin augmente `GwenProvides` à la place.

### GwenEngineBase

Méthodes du registre de services et chargeur WASM sur la surface moteur que reçoivent les plugins. Chaque clé de service est un `GwenServiceKey`. Le type de la valeur est `GwenProvides[K]`. Voir [Plugins WASM](/fr/kit/custom-plugin#plugins-wasm) pour `loadWasmModule`.

| Méthode | Signature |
|---|---|
| `provide` | `provide<K extends GwenServiceKey>(key: K, value: GwenProvides[K]): void` |
| `inject` | `inject<K extends GwenServiceKey>(key: K): GwenProvides[K]` |
| `tryInject` | `tryInject<K extends GwenServiceKey>(key: K): GwenProvides[K] \| undefined` |
| `loadWasmModule` | `loadWasmModule<Exports extends WebAssembly.Exports = WebAssembly.Exports>(options: WasmModuleOptions<Exports>): Promise<WasmModuleHandle<Exports>>` |

## Erreurs

Champs de `GwenError` : `code`, `composable`, `hint`, `docsUrl`.

Tout appel produit `[where] what`, une ligne `Fix:` facultative et une ligne `See`. Deux arguments utilisent `GWEN` comme `where`. `docsUrl` est toujours défini à partir du code et du `docsBase` de la classe qui construit l'erreur.

Valeurs : `GWEN_DOCS_BASE`, `errorDocsAnchor`, `errorDocsUrl`.

## Plage du framework

`CORE_RANGE` vaut `"^1.0.0-alpha.0"`.

Plage de dépendance du groupe framework lié : core, kit, schema, math, physics2d, physics3d, physics-core, renderer-core et camera-core. Un plugin déclare ses pairs `@gwenjs/*` sur cette plage. Elle ne satisfait pas `0.2.x`. Elle correspond aux estampilles du harnais de pile `1.0.0-integration.<UTC yyyymmddHHMMSS>.g<sha7>`.

`FRAMEWORK_RANGES` est un `Readonly<Record<string, string>>` gelé. Chaque package du manifeste release-please a une entrée. Un package du groupe lié vaut `CORE_RANGE`. Chaque autre package vaut `"^"` plus sa version du manifeste. La valeur est générée depuis `.release-please-manifest.json` et `release-please-config.json` (11 entrées).

Valeurs : `CORE_RANGE`, `FRAMEWORK_RANGES`.

## Appels à données constantes {#constant-calls}

Un module dit dans `constantCalls` qu'un appel de son paquet prend des données constantes. `GwenConstantCall` et `GwenConstantReport` sont des types, exportés par `@gwenjs/schema` et `@gwenjs/kit/module`.

`@gwenjs/vite` exécute `check` à la construction du jeu : une valeur fausse dans un appel arrête le build. Voir [Appels à données constantes](../kit/constant-calls).

### GwenConstantCall

| Champ | Type | Description |
|---|---|---|
| `name` | `string` | `<espace>:<règle>` en minuscules, comme une transformation de source. `gwen:` est réservé. |
| `call` | `string` | Le nom exporté. |
| `from` | `string` | La source de l'import. |
| `argument` | `number` | Position de l'argument qui porte les données, à partir de 0. |
| `check` | `(value: unknown, report: GwenConstantReport) => void` | Vérifie la valeur de l'argument. Facultatif. |

### GwenConstantReport

| Méthode | Description |
|---|---|
| `raise(path: readonly (string \| number)[], error: GwenError): never` | Arrête le build à la valeur de `path`, avec l'erreur du kit. Un chemin vide (`[]`) désigne l'argument lui-même. |

## Fonctions de définition {#definers}

Un module dit dans `definers` qu'une fonction de son paquet fabrique ce que fabrique une fonction de GWEN. `GwenDefiner` est un type, exporté par `@gwenjs/schema` et `@gwenjs/kit/module`.

`gwen()` donne `definers` au build : un appel d'une fonction déclarée est lu comme l'appel de GWEN qu'il remplace. `GwenApp.definers` les liste. Une entrée fausse, ou le même couple `call` et `from` deux fois, est un problème `APP:CONFIG_INVALID` avec son chemin, par exemple `<module>.definers.0.makes`. `from` ne nomme jamais GWEN : une dépendance `@gwenjs/` de `@gwenjs/app`, avec tout sous-chemin, `#gwen` et `#gwen/<x>` sont refusés.

`vite build` et le démarrage du serveur de développement s'arrêtent aussi sur une fonction déclarée à coup sûr fausse, avec `APP:CONFIG_INVALID` : `from` ne se résout pas (`<module>.definers.0.from`), ou n'exporte pas `call` (`<module>.definers.0.call`). Une seule erreur les contient toutes. Un `from` qui se résout sous `node_modules` n'est pas lu, et un module apporté par un autre peut avoir un `from` que le jeu ne voit pas.

### GwenDefiner

| Champ | Type | Description |
|---|---|---|
| `call` | `string` | Le nom exporté. |
| `from` | `string` | La source de l'import, comparée lettre à lettre : un paquet qui exporte la fonction par deux chemins déclare les deux. |
| `makes` | `"scene" \| "actor" \| "system" \| "prefab" \| "query" \| "component" \| "layout" \| "zone"` | Ce que l'appel fabrique. |
| `takesName` | `true` | Le nom s'écrit en premier argument. Le build l'écrit pour un acteur, un système et un prefab seulement. Le jeu nomme les autres sortes. Sans ce champ, rien n'est ajouté à l'appel. Facultatif. |
| `optionsAt` | `number` | Pour `"scene"` seulement : position, à partir de 0, de l'argument qui porte les options de la scène. Cet objet est donné tel quel à `defineScene`, même clé, même sens. Un paquet qui renomme ou calcule une option ne le met pas. Facultatif. |

## Contrat des assets

Types seulement. Un package de chargement fournit `AssetsService` et étend `AssetValueMap`. Ce contrat n'a aucune valeur à l'exécution. Les codes `ASSETS:` appartiennent à `@gwenjs/assets`.

### AssetKind

**Signature :**

```ts check
import type { AssetKind as Engine } from "@gwenjs/schema";

type AssetKind = "image" | "audio" | "json" | (string & {});

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
export const same: Equal<AssetKind, Engine> = true;
```

**Description.** Genres d'asset intégrés, plus toute autre chaîne qu'un chargeur nomme. `"image"`, `"audio"` et `"json"` sont les genres intégrés. Un genre personnalisé est n'importe quelle autre chaîne.

### AssetRef

**Signature :**

```ts check
import type { AssetKind, AssetRef as Engine } from "@gwenjs/schema";

interface AssetRef<K extends AssetKind = AssetKind> {
  readonly kind: K;
  readonly key: string;
  readonly url: string;
}

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
export const sameDefault: Equal<AssetRef, Engine> = true;
export const sameImage: Equal<AssetRef<"image">, Engine<"image">> = true;
```

**Description.** Handle d'un asset. `K` est le genre. Un renderer ou une scène détient la référence. Le chargeur qui possède les octets étend le côté valeur.

### AssetValueMap

**Signature :**

```ts check
import type { AssetValueMap as Engine } from "@gwenjs/schema";

interface AssetValueMap {
  image: ImageBitmap | HTMLImageElement;
  audio: AudioBuffer;
  json: unknown;
}

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
// The engine map also holds `mesh`, which the loader example below adds.
export const same: Equal<Pick<Engine, keyof AssetValueMap>, AssetValueMap> = true;
export const keys: Equal<keyof AssetValueMap, Exclude<keyof Engine, "mesh">> = true;
```

**Description.** Associe un genre à la valeur qu'un chargeur renvoie. Un chargeur étend cette interface par fusion de déclaration sur `"@gwenjs/schema"`.

```ts check
declare module "@gwenjs/schema" {
  interface AssetValueMap {
    mesh: { vertices: Float32Array };
  }
}
```

### AssetValue

**Signature :**

```ts check
import type { AssetKind, AssetValue as Engine, AssetValueMap } from "@gwenjs/schema";

type AssetValue<K extends AssetKind> = K extends keyof AssetValueMap ? AssetValueMap[K] : unknown;

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
export const builtIn: Equal<AssetValue<"image">, Engine<"image">> = true;
export const loaded: Equal<AssetValue<"mesh">, Engine<"mesh">> = true;
export const fallback: Equal<AssetValue<"other">, Engine<"other">> = true;
```

**Description.** Valeur chargée du genre `K`. Un genre qu'aucun chargeur n'a déclaré se lit comme `unknown`. Une augmentation de `AssetValueMap` l'affine.

### AssetsService

Registre qu'un chargeur fournit. La clé `assets` de `GwenProvides` est ce service. Le code de jeu le lit avec `engine.inject('assets')`.

| Méthode | Signature                                                   |
| ------- | ----------------------------------------------------------- |
| `has`   | `has(ref: AssetRef): boolean`                               |
| `get`   | `get<K extends AssetKind>(ref: AssetRef<K>): AssetValue<K>` |

`has` est vrai une fois l'asset chargé. Il ne lance jamais. `get` lance quand l'asset n'est pas encore chargé. Le code est `ASSETS:NOT_LOADED`. Cette constante vit dans `@gwenjs/assets`.

## Contrat de sauvegarde

Des types seulement. Un plugin d'exécution le fournit comme service `saveStorage` de `GwenProvides`. [`indexedDbStorage()`](/fr/api/renderer-core#indexeddbstorage) est l'implémentation navigateur.

### SaveStorage

**Signature :**

```ts check
import type { SaveStorage as Engine } from "@gwenjs/schema";

interface SaveStorage {
  read(slot: string): Promise<string | undefined>;
  write(slot: string, text: string): Promise<void>;
  remove(slot: string): Promise<void>;
}

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
export const same: Equal<SaveStorage, Engine> = true;
```

**Description.** Garde un texte par emplacement. `read` donne `undefined` quand l'emplacement est vide ; `""` est un texte. `write` est tout ou rien : une écriture qui échoue ou qui est coupée laisse le dernier texte. `remove` vide l'emplacement. Les appels prennent effet dans l'ordre où ils sont faits, sans attendre le précédent.

## Contrat d'introspection

Un build de développement fournit un service `introspection` en lecture seule. Un build de production ne le fournit pas. On le lit avec `engine.tryInject("introspection")`. `engine.inject("introspection")` lève `CORE:PLUGIN_NOT_FOUND` quand le service est absent. Un plugin `devOnly` liste `introspection` dans `requires.services`. Voir [Plugins réservés au dev](/fr/kit/custom-module#plugins-reserves-au-dev).

`GwenProvides.introspection` vaut `GwenIntrospection`. La clé appartient au moteur et n'existe qu'en développement : aucun plugin ne peut la fournir, et seul un build de développement l'enregistre. Le module du contrat n'importe aucun paquet `@gwenjs/*`.

Valeurs :

- `GWEN_INTROSPECTION_SERVICE` vaut `"introspection"`.
- `GWEN_INTROSPECTION_VERSION` vaut `2`.
- `GWEN_INTROSPECTION_DEFAULT_MAX_PAGE` vaut `1000`.
- `GWEN_INTROSPECTION_ERROR_CODES` est gelé. `PAGE_INVALID` vaut `"CORE:INTROSPECTION_PAGE_INVALID"`.

### GwenIntrospection

Chaque membre est une propriété `readonly`. Le service est gelé, comme `limits` et les objets renvoyés par `revisions`, `snapshot`, `entities`, `entity` et `hooks`. Rien ici ne modifie le moteur.

| Champ | Description |
|---|---|
| `version` | Version du contrat. Le type est `number`, donc une version ultérieure passe encore le typage. Comparez-la à `GWEN_INTROSPECTION_VERSION` avant de lire. |
| `limits` | `GwenIntrospectionLimits` fixé pour ce moteur. |
| `revisions` | `() => GwenIntrospectionRevisions`. Interrogez ceci, puis lisez ce qui a bougé. |
| `snapshot` | `() => GwenIntrospectionSnapshot`. Le moteur, sans les lignes d'entités. |
| `entities` | `(page: GwenIntrospectionPageRequest) => GwenIntrospectionEntityPage`. Une demande hors limites lève [`CORE:INTROSPECTION_PAGE_INVALID`](/fr/api/errors#core-introspection-page-invalid). |
| `entity` | `(id: bigint) => GwenIntrospectionEntity`, ou `undefined` quand cet id n'est pas une entité vivante porteuse d'un composant. Une entité dormante est renvoyée avec `dormant: true`. Il vaut aussi `undefined` sur un moteur arrêté ou en faute. Ne lance jamais. |
| `hooks` | `() => readonly GwenIntrospectionHookCount[]`. Écouteurs du bus du moteur, sauf l'enregistreur de scènes de l'introspection. L'écouteur `engine:stop` du moteur lui-même est compté. |

```ts check
import type { GwenIntrospection, GwenIntrospectionEntityPage } from "@gwenjs/schema";

export function firstPage(introspection: GwenIntrospection): GwenIntrospectionEntityPage {
  return introspection.entities({ offset: 0, limit: introspection.limits.maxPageSize });
}
```

### GwenIntrospectionLimits

| Champ | Description |
|---|---|
| `maxPageSize` | Plus grand `limit` qu'une page `entities` accepte. Une demande plus grande est une erreur, jamais tronquée. |

### GwenIntrospectionPageRequest

| Champ | Description |
|---|---|
| `offset` | Index de la première entité à lister. Un entier sûr, `0` ou plus. |
| `limit` | Nombre d'entités à lister. Un entier sûr de `1` à `limits.maxPageSize`. |

### GwenIntrospectionPageInvalid

Ce type nomme les trois faits que le message d'erreur énonce. L'erreur lancée ne porte pas cet objet.

| Champ | Description |
|---|---|
| `field` | `"page"` quand la demande n'est pas un objet, sinon `"offset"` ou `"limit"`. |
| `value` | La valeur reçue, telle quelle. |
| `maxPageSize` | Le `limits.maxPageSize` en vigueur. |

`entities` lance un `GwenError`. Ses clés propres sont `name`, `code`, `composable`, `hint` et `docsUrl`. Il n'a pas de propriété `field`, `value` ou `maxPageSize`. Le message nomme la partie refusée, la valeur et le plafond. Les contrôles suivent cet ordre : la page, puis `offset`, puis `limit`.

### GwenIntrospectionRevisions

Chaque compteur ne fait que croître. Comparez un compteur à la valeur lue la fois précédente. Une section a changé entre ces deux lectures quand son compteur a bougé. La première lecture n'a pas de valeur antérieure : gardez-la, et comparez la lecture suivante avec elle.

| Champ | Description |
|---|---|
| `frame` | Frames déjà exécutées. |
| `scenes` | Pile de scènes poussée ou retirée. |
| `systems` | Systèmes ajoutés, retirés, mis en pause ou repris. |
| `plugins` | Plugins installés ou retirés. |
| `services` | Services fournis ou retirés. |
| `components` | Composants enregistrés. |
| `hooks` | Écouteurs de hooks ajoutés ou retirés. |

### GwenIntrospectionComponent

| Champ | Description |
|---|---|
| `name` | Nom du composant. |
| `typeId` | Identifiant numérique du type dans le magasin de composants. |
| `fields` | Noms des champs, dans l'ordre du schéma. |

### GwenIntrospectionSystem

| Champ | Description |
|---|---|
| `id` | Identifiant stable. Les listes `phases` portent cet id. |
| `name` | Nom affiché. |
| `paused` | Vrai tant que le système est en pause. |
| `isolated` | Vrai quand une erreur a isolé le système. |
| `frameMs` | Facultatif. Temps synchrone de `onBeforeUpdate`, `onUpdate`, `onAfterUpdate` et `onRender`, plus `total`. Présent seulement quand `timing` est vrai et que ce système a tourné une fois pendant la mesure. |
| `lastRunFrame` | Facultatif. La frame que `frameMs` décrit. Présent si et seulement si `frameMs` est présent. |

### GwenIntrospectionPlugin

| Champ | Description |
|---|---|
| `name` | Nom du plugin. |
| `provides` | Clés de service que le plugin fournit. |
| `requires` | `plugins`, `services` et `optional`, tels que déclarés. Une entrée de `plugins` est un nom, ou `{ name, extensionApi }` avec `extensionApi` typé `unknown`. |
| `extensionApi` | `{ major, minor }`, ou `null` quand le plugin n'en expose pas. |
| `isolated` | Vrai quand une erreur a isolé le plugin. |

### GwenIntrospectionService

| Champ | Description |
|---|---|
| `key` | Clé de service. |
| `owner` | Nom du plugin, `"<engine>"` pour une clé du moteur, ou `null` quand aucun plugin n'a fourni la clé depuis son `setup()`. |

### GwenIntrospectionSnapshot

| Champ | Description |
|---|---|
| `state` | `GwenEngineState` : `idle`, `starting`, `running`, `stopping`, `stopped` ou `faulted`. |
| `frameCount` | Frames terminées. |
| `entityCount` | Entités vivantes. `0` quand `state` vaut `"faulted"` ou `"stopped"`. |
| `debug` | L'option `debug` du moteur, telle qu'elle a été fixée. |
| `timing` | Égal à `debug` dans un build de développement. Dit si une ligne de système peut porter `frameMs`. |
| `scenes` | Pile de scènes actives, du bas vers le haut. Le dernier nom est la scène active. Vide avant la première entrée. |
| `components` | Types de composants enregistrés. |
| `systems` | Systèmes enregistrés. |
| `phases` | Ids de systèmes par phase, dans l'ordre d'exécution : `beforeUpdate`, `update`, `afterUpdate`, `render`. Un système désabonné est retiré. |
| `plugins` | Plugins installés, dans l'ordre d'installation. |
| `services` | Services enregistrés, dans l'ordre d'enregistrement. |

### GwenIntrospectionEntity

| Champ | Description |
|---|---|
| `id` | Identifiant d'entité. Un `EntityId` est un `bigint`. |
| `dormant` | `true` quand un pool a rangé cette entité. Elle est vivante, garde ses composants et les requêtes l'ignorent. La lister ne la réveille jamais. |
| `actor` | `{ id, name }` facultatif, présent quand une portée d'acteur vivante possède cet id. |
| `components` | Composants de l'entité. Chaque instantané `values` peut contenir un `bigint`. |

### GwenIntrospectionEntityPage

| Champ | Description |
|---|---|
| `available` | Faux seulement quand `state` vaut `"faulted"`. Alors `items` est vide et `total` vaut `0`. Un moteur arrêté renvoie une page vide avec `available` vrai. |
| `total` | Entités vivantes dans le moteur. |
| `listed` | Entités qui ont au moins un composant, éveillées ou dormantes, sur tout le moteur. `total - listed` compte les entités vivantes sans composant. |
| `items` | Cette page de ces entités, par index d'entité croissant. |

### GwenIntrospectionHookCount

`hooks()` renvoie une ligne par hook qui a un écouteur, triée par nom. Les espions `beforeEach` et `afterEach` ne sont pas comptés.

| Champ | Description |
|---|---|
| `name` | Nom du hook. |
| `count` | Écouteurs enregistrés sur ce hook. |

## Contrat de debug physique

Un build de développement de `@gwenjs/physics2d` fournit les colliders et les rayons de son monde sous `physics2d:debug`. Un build de production ne le fait pas : `engine.tryInject("physics2d:debug")` donne `undefined`.

| `PhysicsDebug2D` | Sens |
| --- | --- |
| `visible` | L'option `debug` de la config physique. Un overlay démarre affiché quand elle est vraie. |
| `colliders()` | Une liste de `DebugCollider2D` : les colliders présents dans le monde. La lecture ne change rien. |
| `rays()` | Une liste de `DebugRay2D` : les rayons `useRaycast` vivants, chacun à son dernier lancer. La lecture ne lance rien. |

| `DebugCollider2D` | Sens |
| --- | --- |
| `shape` | Le contour, une union sur `kind`. Voir ci-dessous. |
| `x`, `y`, `angle` | Pose monde du collider, en unités monde et en radians. L'offset est appliqué et tourné. |
| `state` | `static`, `dynamic`, `kinematic` ou `asleep` : un corps dynamique endormi. |
| `sensor` | Vrai pour un capteur. |
| `entityId` | Absent pour un chunk de tilemap. |
| `colliderId` | Absent quand l'ajout n'en a pas donné. |

| `kind` | Autres membres |
| --- | --- |
| `box` | `hw`, `hh` : demi-tailles. |
| `circle` | `radius`. Une balle à sens unique est un cercle. |
| `capsule` | `radius`, `halfHeight`, le long de l'axe Y local. |
| `polygon` | `points` : `{ x, y }` locaux, fermé. |
| `polyline` | `points` : `{ x, y }` locaux, ouvert. |

Un collider n'est pas listé quand il est retiré ou a `enabled = false`, quand son corps est retiré ou désactivé, ou quand son entité est détruite, rendue à son pool ou dormante.

| `DebugRay2D` | Sens |
| --- | --- |
| `start` | L'origine `{ x, y }` du dernier lancer, en unités monde. |
| `end` | Le point d'impact. Sans impact, le point à `maxDist` dans la direction. |
| `hit` | Absent sans impact. `point` et `normal`, tous deux `{ x, y }`. La normale est `(0, 0)` quand un rayon solide part de l'intérieur d'une forme. |

Un rayon n'est pas listé avant son premier lancer ni après un lancer qui lève une erreur, quand il est libéré par `dispose()`, quand son scope se termine ou est rendu à son pool, quand sa scène dort, ou quand son plugin physique est retiré. Un rayon en erreur, endormi ou rendu à son pool revient à son prochain lancer réussi. `castRay`, `castShape`, `useShapeCast` et les requêtes de recouvrement ne sont jamais listés.

Un build de développement de `@gwenjs/renderer-core` fournit la [superposition des colliseurs](../advanced/debug-mode.md#superposition-des-colliseurs) sous `colliderOverlay`. Dans un build de production, `engine.tryInject("colliderOverlay")` donne `undefined`.

| `ColliderOverlayService` | Sens |
| --- | --- |
| `visible` | Vrai tant que la superposition est affichée. Faux avant le démarrage et sans `physics2d:debug`. |
| `toggle(visible?)` | La montre ou la cache, ou l'inverse sans argument. Avant le démarrage, fixe l'état de départ. |

### Colliders 3D

Un build de développement de `@gwenjs/physics3d` fournit les colliders de son monde sous `physics3d:debug`. Un build de production ne le fait pas. Rien ne les dessine : la superposition des colliseurs ne montre que la 2D.

| `PhysicsDebug3D` | Sens |
| --- | --- |
| `visible` | L'option `debug` de la config physique. |
| `colliders()` | Une liste de `DebugCollider3D` : les colliders présents dans le monde. La lecture ne change rien. |

| `DebugCollider3D` | Sens |
| --- | --- |
| `shape` | Une union sur `kind`. Voir ci-dessous. |
| `x`, `y`, `z` | Position monde du collider, en mètres. L'offset est appliqué et tourné. |
| `rotation` | Quaternion monde `{ x, y, z, w }`. Il porte l'`axis` d'une capsule selon X ou Z. |
| `state` | `static`, `dynamic`, `kinematic` ou `asleep` : un corps dynamique endormi. |
| `sensor` | Vrai pour un capteur. |
| `entityId` | L'entité du corps. |
| `colliderId` | Absent pour une boîte de `bulkSpawnStaticBoxes`. |

| `kind` | Autres membres |
| --- | --- |
| `box` | `hw`, `hh`, `hd` : demi-tailles. |
| `sphere` | `radius`. |
| `capsule` | `radius`, `halfHeight`, le long de l'axe Y local. |
| `convex` | `points` : les sommets `{ x, y, z }` locaux tels que donnés. `addCollider` garde votre tableau : n'y écrivez pas. |
| `mesh` | `vertices` : `[x0, y0, z0, …]`, en local. `indices` : trois par triangle. Les deux sont vides pour un mesh précalculé : aucun n'est gardé en JS. |
| `heightfield` | `rows`, `cols`, `heights`, `scaleX`, `scaleY`, `scaleZ`. Voir ci-dessous. |

Les `heights` d'un heightfield sont rangées ligne par ligne : lignes selon Z, colonnes selon X. La grille est centrée sur la position du collider. L'échantillon `[r * cols + c]`, de hauteur `h`, est en local à `((c / (cols - 1) - 0.5) * scaleX, h * scaleY, (r / (rows - 1) - 0.5) * scaleZ)`.

Les tableaux d'un mesh et d'un heightfield sont ceux de la liste, les mêmes à chaque lecture : n'y écrivez pas.

Non listé : ce que la 2D ne liste pas.

## Migration

Un plugin qui importe `@gwenjs/core` déplace ses imports vers `@gwenjs/schema` et les entrées `#gwen/<x>` : voir [Sortir un plugin du core](/fr/kit/leaving-core).

`GWEN_FRAMEWORK_HOOK_NAMESPACES` garde son nom et change de forme. C'était un objet figé qui associait chaque espace de noms du framework à son paquet propriétaire. C'est désormais une liste figée des quatre noms : `["viewport", "camera", "physics", "physics3d"]`. `FrameworkHookNamespace` reste l'union de ces quatre noms.

| Genre | Ancien | Nouveau |
| --- | --- | --- |
| valeur | `GWEN_FRAMEWORK_HOOK_NAMESPACES.viewport` (le paquet propriétaire) | pas de remplacement : le propriétaire de chaque nom est interne à `@gwenjs/plugin-conformance` |
| valeur | `Object.keys(GWEN_FRAMEWORK_HOOK_NAMESPACES)` | `GWEN_FRAMEWORK_HOOK_NAMESPACES` |
| valeur | `key in GWEN_FRAMEWORK_HOOK_NAMESPACES` | `GWEN_FRAMEWORK_HOOK_NAMESPACES.includes(key)` |

Les diagnostics de `@gwenjs/plugin-conformance` gardent leurs messages, dont `owned by <paquet>`.

### Contrats du moteur désormais déclarés dans `@gwenjs/schema`

Un plugin nomme ses contrats du moteur et ses types de requête depuis `@gwenjs/schema` seul. `@gwenjs/core` réexporte chaque nom ci-dessous depuis la même entrée qu'avant : aucun import ne change.

| Genre | Noms désormais disponibles depuis `@gwenjs/schema` |
| --- | --- |
| moteur | `EngineErrorBus`, `EngineFrame`, `EngineMemory`, `GwenWasmError` |
| requête | `Query`, `QueryChunk`, `ChunkColumns`, `LiveQuery`, `EntityAccessor` |
| mémoire | `MemoryView`, `MemoryViewArray`, `MemoryViewDescriptor`, `MemoryViewType`, `WasmMemoryRegion` |
| composant | `Types`, `ComponentDefinition`, `ComponentSchema`, `InferComponent`, `InferSchemaType`, `SchemaType`, `ComponentBody`, `ComponentDef` |
| erreur | `CoreErrorCodes`, `GwenPluginNotFoundError`, `GwenConfigError` |
| moteur des plugins | `GwenPluginEngine`, `PluginHookBus`, `EngineLocal` |
| surface wasm | `WasmEntityId`, `WasmEngineBase`, `WasmSurfaceSpec`, `WasmSurfaceHandle` |
| module wasm | `WasmModuleOptions`, `WasmModuleHandle`, `WasmChannelOptions`, `WasmRegionView`, `WasmRingBuffer` |
| spawn de prefab | `PrefabDefinition`, `PrefabEntries`, `PrefabInit`, `PrefabSetter`, `SpawnArgs`, `SpawnPlace`, `SpawnParent` |

