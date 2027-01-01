---
title: "@gwenjs/kit"
description: "Référence API pour @gwenjs/kit."
---

# @gwenjs/kit

`pnpm add @gwenjs/kit`

Système de plugins et de modules pour étendre GWEN. Fournit des utilitaires pour créer des modules réutilisables, des auto-imports et des intégrations au moment du build.

`@gwenjs/kit` exporte aussi `getCurrentScope`, `useLogger`, `useErrorReporter`, `usePerfMark`, `GwenModuleDefinitionError`, `tryUseEngine`, `EngineSlot`, `GwenContextError`, `KitErrorCodes`, `GwenContextErrorCodes`, `GWEN_CONTEXT_BOUNDARIES` et `GwenContextBoundary`.

`GwenContextError(code, composable, options?)` nomme le composable et `validContexts`. `GWEN_CONTEXT_BOUNDARIES` associe chaque code à ces sites d'appel. `tryUseEngine()` retourne le moteur que `useEngine()` retourne, ou `undefined` là où cet appel lance `CORE:OUTSIDE_ENGINE_CONTEXT`. Il ne lance jamais.

**Usage :**
```ts check
import type { AutoImport, DeepPartial } from '@gwenjs/kit'
```

## Composables d'observabilité

`useLogger()` et `usePerfMark()` lisent le logger du moteur du scope actif. `useErrorReporter().report` lance une `GwenError` (code `NAMESPACE:REASON`, cause facultative) et n'écrit aucun log.

`useLogger()` s'appelle dans une fabrique `defineSystem()`, `defineActor()` ou `defineScene()`, ou dans le `setup()` d'un plugin. Il retourne le logger du moteur, étiqueté `<type>:<nom>` (par exemple `system:Mover` ou `plugin:audio`). Sans nom, l'étiquette utilise l'id du scope.

Hors de tout scope, y compris après un `await` dans le `setup()` d'un plugin, il lance `GwenContextError` avec le code `CORE:OUTSIDE_ENGINE_CONTEXT`. `useErrorReporter()` et `usePerfMark()` font de même.

```ts check
import { defineSystem } from '@gwenjs/core/system'
import { useLogger } from '@gwenjs/kit'

export const mover = defineSystem('Mover', () => {
  const log = useLogger()
  log.info('ready')
})
```

## Flags de build et `featureDisabled`

`@gwenjs/schema` déclare une seule fois les flags de build, et `@gwenjs/kit` charge cette déclaration. Un fichier qui importe seulement `@gwenjs/kit` peut lire `__GWEN_DEV__` et chaque flag du moteur (`__GWEN_SCENES__`, `__GWEN_SCENE_NAV__`, `__GWEN_SCENE_STACK__`, `__GWEN_SCENE_KEEPALIVE__`, `__GWEN_SCENE_GUARDS__`, `__GWEN_SCENE_PRELOAD__`, `__GWEN_SCENE_HISTORY__`, `__GWEN_SIM_HOLD__`, `__GWEN_HIDDEN_HOLD__`). `__GWEN_DEV__` est un `boolean`. Un flag du moteur est `boolean | undefined`. Lis-le avec `typeof __GWEN_X__ !== "undefined" ? __GWEN_X__ : true`.

Un flag qu'un module possède est nommé par ce module, jamais par kit. Le module le déclare dans `features` de `defineGwenModule`. Son fichier d'exécution le type au niveau du module, avec `declare const __GWEN_X__: boolean | undefined`, et le lit avec la même forme `typeof`. Sans define, il vaut `true`.

`featureDisabled(namespace, feature, what)` retourne la `GwenError` à lancer quand un appel protégé s'exécute alors que sa fonctionnalité est désactivée :

```ts check
import { featureDisabled } from "@gwenjs/kit";

declare const timeScaleOn: boolean;

if (!timeScaleOn) throw featureDisabled("AUDIO", "audioTimeScale", "followTimeScale");
```

Le code est `<NAMESPACE>:FEATURE_DISABLED` (`AUDIO:FEATURE_DISABLED` ci-dessus). Le lien de docs utilise la base de docs de cet espace de noms. Un build dev dit `followTimeScale needs the build feature "audioTimeScale", which is off in this build. Set features.audioTimeScale = true in gwen.config.ts.` Un build prod dit `features.audioTimeScale is off (followTimeScale)`. Un jeu qui n'appelle jamais le helper ne paie aucun octet pour lui.

La règle des codes d'erreur d'un satellite : un espace de noms par package, listé dans `GWEN_ERROR_NAMESPACES` de `@gwenjs/schema` avec sa base de docs. Le code de fonctionnalité désactivée est toujours `<NAMESPACE>:FEATURE_DISABLED`. Un espace de noms que la table ne contient pas, ou un argument vide, lance `KIT:FEATURE_DISABLED_INVALID`. Le contrôle `error-prefix` de `@gwenjs/plugin-conformance` signale un appel `featureDisabled` dont l'espace de noms n'est pas le `gwen.errorPrefix` du package.

## Fonctionnalités de module

`features` de `defineGwenModule` liste les fonctionnalités facultatives qu'un module possède ou dont il a besoin. C'est une liste, ou une fonction des options résolues (les valeurs de l'utilisateur sur `defaults`, `defaults` seul sans section). `@gwenjs/app` appelle la fonction une fois par exécution du module : deux `GwenApp` avec deux jeux d'options gardent deux listes.

```ts check
import { defineGwenModule } from "@gwenjs/kit/module";

export default defineGwenModule<{ timeScale: boolean }>({
  meta: { name: "@gwenjs/audio", configKey: "audio" },
  defaults: { timeScale: true },
  features(options) {
    const uses = [{ call: "playSound", from: "@gwenjs/audio", argument: 1, option: "followTimeScale" }];
    const stream = [{ call: "defineSound", from: "@gwenjs/audio", argument: 0, value: "stream" }];
    return [
      { name: "audioTimeScale", flag: "__GWEN_AUDIO_TIMESCALE__", ...(options.timeScale ? { uses } : { off: true }) },
      { name: "audioStream", flag: "__GWEN_AUDIO_STREAM__", uses: stream },
    ];
  },
  setup() {},
});
```

`off: true` fixe la fonctionnalité à `false`, comme le fait `features.audioTimeScale: false` de `gwen.config.ts`, avec ou sans `flag`. Toute autre valeur est un problème `APP:CONFIG_INVALID` à `<module>.features.<nom>`.

- Un usage de la fonctionnalité dans le jeu, ou un module qui en a besoin, fait échouer le build avec `VITE:FEATURE_OFF`, en nommant le module. L'indice dit de changer l'option du module ou de retirer l'usage, jamais de mettre `features.<nom>` à `true`.
- `features.<nom>: true` face à un module qui la désactive fait échouer le build avec `VITE:FEATURE_OFF`. `features.<nom>: false` n'est pas une erreur.
- Une fonction qui lance, ou qui retourne autre chose qu'un tableau, est un problème `APP:CONFIG_INVALID` à `<module>.features`.

Une déclaration active sa fonctionnalité avec `uses`, une liste de règles. Le build lit chaque règle dans le code du jeu. Il suit l'export de `from`, même sous un alias ou un espace de noms, et jamais le même mot d'un autre paquet.

- `{ import, from }` : le code utilise cet export. Avec `doubt: true`, il avertit sous `false` au lieu d'échouer.
- `{ call, from, option }` : un objet donné à l'appel écrit la clé `option`. `argument` désigne le seul argument à lire. Avec `value`, seule cette valeur compte. Avec `topLevel: true`, l'option est une clé de l'argument lui-même : la valeur d'une autre clé n'est pas lue, sauf un `__proto__: valeur` littéral, et un argument tableau n'est pas un usage.
- `{ call, from, argument, value }` : l'argument d'index `argument` (0 pour le premier) vaut `value`, une chaîne, un nombre ou un booléen. Un autre littéral, ou pas d'argument, n'est pas un usage.
- `{ service }` : le code peut atteindre ce service.
- `{ method, option }` : l'appel d'une méthode de ce nom, sur n'importe quel objet, écrit la clé `option`. `value`, `argument` et `topLevel` sont ceux d'une règle `call`. La méthode prise sur son objet compte aussi : lue pour sa valeur, ou déstructurée. `x[name](…)` avec un nom que le build ne peut pas lire compte aussi. Une lecture qui ne fait que tester ou calculer (`if (x.shake)`, `x.shake * 2`) ne compte pas. Le test d'un `for`, la valeur d'un `switch` et une lecture à côté de `&&`, `||` ou `??` comptent encore. L'objet n'est pas prouvé, donc tout objet qui a cette méthode compte : donnez cette règle à une méthode au nom rare. Elle n'affiche aucune note de build sans `engine.debug: true` et ne fait jamais échouer un build : sous `false` elle avertit. Pour `x[name](…)`, elle n'avertit pas : `engine.debug: true` le liste. Une méthode prise sans appel, sous un nom que le build ne peut pas lire (`const f = camera[name]`), n'est pas vue. Un appel construit à partir de données (`Reflect.apply`) n'est pas vu : `features.<name>: true` garde la fonctionnalité.

Chaque règle accepte aussi `what`, les mots du message de build. Ce que le build ne sait pas lire active la fonctionnalité, par sécurité.

Dans l'exemple plus haut, `defineSound("stream", url)` active `audioStream`. `defineSound("clip", url)` non. `defineSound(kind, url)` l'active, car le build ne sait pas lire `kind`.

## Définition de plugins

**Exports :** `definePlugin`, `createExtensionRegistry`, `isExtensionApiCompatible`, `satisfiesPluginContract`, `optionalService`, `watchService`, `GwenPluginFactory`, `GwenPluginDeclaration`, `GwenPluginOptionsInput`, `GwenPluginSetupEngine`, `GwenPluginDefinition`, `GwenDeclaredPlugin`, `GwenPluginProvidedKeys`, `ExtensionRegistry` (types), plus les ré-exports du schéma : `GwenPlugin`, `GwenProvides`, `GwenRuntimeHooks`, `EntityId`, `ComponentType`, `PluginErrorContext`, `createEntityId`, `unpackEntityId`.

**Usage :**
```ts check
import { createExtensionRegistry, definePlugin, isExtensionApiCompatible, satisfiesPluginContract } from '@gwenjs/kit/plugin'
import type { ExtensionRegistry, GwenPlugin } from '@gwenjs/kit/plugin'
import type { GwenEngineBase } from '@gwenjs/schema'
```

### definePlugin(declaration?, factory)

**Signature:**
```ts check
import type {
  GwenDeclaredPlugin,
  GwenPluginDeclaration,
  GwenPluginDefinition,
  GwenPluginFactory,
  GwenPluginOptionsInput,
} from '@gwenjs/kit/plugin'
import type { GwenExtensionApi, GwenPluginServiceKey } from '@gwenjs/schema'

// 1. Ni services ni options
declare function definePlugin<TPlugin extends GwenPluginDefinition<never>>(
  factory: () => TPlugin
): GwenPluginFactory<void, TPlugin & GwenDeclaredPlugin<never>>

// 3. Des options, avec ou sans services (`provides` peut valoir `[]`)
declare function definePlugin<O extends object, const K extends GwenPluginServiceKey, TPlugin extends GwenPluginDefinition<K>>(
  declaration: GwenPluginDeclaration<O, K>,
  factory: (options: Readonly<O>) => TPlugin
): GwenPluginFactory<GwenPluginOptionsInput<O>, TPlugin & GwenDeclaredPlugin<K>>

// 2. Des services, sans options
declare function definePlugin<const K extends GwenPluginServiceKey, TPlugin extends GwenPluginDefinition<K>>(
  declaration: { readonly provides: readonly K[]; readonly extensionApi?: GwenExtensionApi },
  factory: () => TPlugin
): GwenPluginFactory<void, TPlugin & GwenDeclaredPlugin<K>>
```

**Description.** Crée une fabrique de plugin. Le premier argument, optionnel, déclare les clés de service que le plugin fournit, ses options (`defaults`, `validate` optionnel) et un `extensionApi` optionnel. La fabrique reçoit les options résolues et gelées, c'est-à-dire `defaults` fusionné sur un niveau avec l'argument de l'appelant, et retourne une définition de plugin. `definePlugin` écrit `provides` et `validateOptions` dessus, et `extensionApi` quand la déclaration le porte. Les seules clés du retour de la factory sont `name`, `setup(engine)`, `teardown`, `onError`, `requires` et `hot`. Toute autre clé est une erreur de type, et `engine.use()` rejette un callback de frame comme `onUpdate` avec `CORE:PLUGIN_INVALID_SHAPE`. Enregistrez le travail de frame avec `engine.hooks.hook` dans `setup`. Une erreur de `setup()` n'est pas enveloppée : elle est publiée en `CORE:PLUGIN_SETUP_ERROR`, puis `engine.use()` rejette avec l'erreur d'origine. `createExtensionRegistry`, `isExtensionApiCompatible`, `ExtensionRegistry` (type), `optionalService` et `watchService` s'importent aussi depuis `@gwenjs/kit/plugin`.

### createExtensionRegistry({ name })

**Signature :**
```ts check
import type { ExtensionRegistry } from '@gwenjs/kit/plugin'

declare function createExtensionRegistry<T>(opts: { readonly name: string }): ExtensionRegistry<T>
```

**Description.** Retourne un registre de contributions d'extension. Il ne lit aucun contexte ambiant : une base en crée un dans `setup`, pour chaque moteur. `register(owner, item)` retourne un disposer idempotent. `forEach` et `invokeEach` parcourent les items présents au début du passage, dans cet ordre. Un dispose pendant le passage saute un item pas encore visité. `invokeEach(errors, failureCode, fn)` ne relance jamais : un item qui lance émet un événement `error` sur `errors` et cet enregistrement est disposé.

### isExtensionApiCompatible(required, actual)

**Signature :**
```ts check
import type { GwenExtensionApi } from '@gwenjs/schema'

declare function isExtensionApiCompatible(required: GwenExtensionApi, actual: GwenExtensionApi | undefined): boolean
```

**Description.** Pure. Vrai quand `actual` est défini, `actual.major === required.major`, et `actual.minor >= required.minor`. C'est le contrôle de `engine.use` pour une entrée objet de `requires.plugins`.

**Exemple:**
```ts check
import { defineConfig } from '@gwenjs/app';
import { definePlugin } from '@gwenjs/kit/plugin';

export const MyPlugin = definePlugin(
  { provides: [], options: { defaults: { debug: false } } },
  (opts) => ({
    name: 'my-plugin',
    async setup(engine) {
      if (opts.debug) console.log('MyPlugin loaded');
    }
  })
);

// Dans votre configuration d'app, déclarez le plugin par paquet et export :
export default defineConfig({
  plugins: [{ src: './src/my-plugin', export: 'MyPlugin', options: { debug: true } }],
});
```

## Définition de modules

**Exports :** `defineGwenModule`, `validateGwenModule`, `GwenModuleDefinitionError`, `GwenModule` (type), `GwenModuleDefinition` (type), `GwenKit` (type), `GwenBuildHooks` (type), `GwenBaseConfig` (type), `GwenConstantCall` (type), `GwenConstantReport` (type)

**Usage :**
```ts check
import { defineGwenModule } from '@gwenjs/kit/module'
import type { GwenKit, GwenModule } from '@gwenjs/kit/module'
```

### defineGwenModule(definition)

**Signature :**
```ts check
import { defineGwenModule as engineDefineGwenModule } from '@gwenjs/kit/module'
import type { GwenBroughtModules, GwenModuleDefinition, GwenModuleFactory } from '@gwenjs/kit/module'

type Listed = { readonly 'gwen:no-slot'?: never }
declare function defineGwenModule<Options extends object & { modules?: never } = Record<string, never>, Brings extends GwenBroughtModules = never>(
  definition: Omit<GwenModuleDefinition<Options>, 'modules'> & { modules?(options: Options): Brings | Promise<Brings> | Listed | Promise<Listed> }
): GwenModuleFactory<Options, Brings>

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false
export const signature: Equal<typeof defineGwenModule, typeof engineDefineGwenModule> = true
```

**Description.** Définit un module GWEN pour la configuration au build. Un module enregistre des plugins, des auto-imports et des extensions Vite. Il est référencé par son nom dans `gwen.config.ts`. Il retourne un `GwenModuleFactory<Options>` (exporté depuis `@gwenjs/kit/module`) : le module avec ses `meta`, `defaults` et `setup`, qui est aussi une fonction. Appelez-le avec des options partielles pour faire une entrée de `modules`, ou listez-le tel quel.

**Paramètres :**
| Paramètre | Type | Description |
|---|---|---|
| `definition.meta.name` | `string` | Identifiant du module (ex. `'@my-scope/input'`) |
| `definition.meta.configKey` | `string` | Clé dans `gwen.config.ts` pour les options (optionnel) |
| `definition.meta.coreBuild` | `{ id: string }` | Build du cœur dont le module a besoin, ex. `{ id: 'physics2d' }` (optionnel ; absent = le build sans physique) |
| `definition.defaults` | `DeepPartial<Options>` | Valeurs par défaut des options (optionnel) |
| `definition.setup` | `(options, gwen) => void` | Fonction de setup au build |
| `definition.modules` | `(options) => GwenBroughtModules` | Modules apportés, par nom d'emplacement (optionnel) |

**Validation.** `defineGwenModule()` vérifie la définition et lève `GwenModuleDefinitionError` (`KIT:MODULE_INVALID`). `fields` liste chaque chemin en échec : `meta` (objet manquant), `meta.name` (absent, vide ou entouré d'espaces ; `:` est permis), `meta.configKey` et `meta.version` (pas des chaînes quand ils sont présents), `meta.coreBuild.id` (`meta.coreBuild` n'est pas un objet avec un `id` en chaîne non vide, quand il est présent), `defaults` (pas un objet simple), `setup` (pas une fonction), `validate` (pas une fonction quand elle est présente). `meta.name` est obligatoire. C'est un changement cassant par rapport aux versions précédentes, où une définition sans nom se chargeait. `modules` (pas une fonction) et `defaults.modules` (clé réservée) sont aussi refusés.

**Exemple :**
```ts check
import { defineGwenModule } from '@gwenjs/kit/module'

export default defineGwenModule<{ volume?: number }>({
  meta: {
    name: '@my-scope/audio',
    configKey: 'audio',
  },
  defaults: { volume: 0.8 },
  setup(options, gwen) {
    gwen.addPlugin({ src: "@my-scope/audio", export: "AudioPlugin", options })
    gwen.addAutoImports([
      { name: 'useAudio', from: '@my-scope/audio' },
    ])
  },
})
```

### Types

#### GwenModule

```text
type GwenModule<Options extends object = Record<string, never>> =
  GwenModuleDefinition<Options>
```

Instance de module résolue. Structurellement identique à `GwenModuleDefinition`. `defineGwenModule()` retourne un `GwenModuleFactory<Options>`, qui est ce module et aussi une fonction.

#### GwenModuleDefinition

```ts check
import type { DeepPartial } from '@gwenjs/kit'
import type { GwenBroughtModules, GwenKit, GwenModuleDefinition as EngineDefinition } from '@gwenjs/kit/module'
import type { GwenConfigIssue, GwenModuleFeature } from '@gwenjs/schema'

interface GwenModuleDefinition<Options extends object = Record<string, never>> {
  meta: {
    name: string
    configKey?: string
    version?: string
    coreBuild?: { id: string }
  }
  defaults?: DeepPartial<Options>
  implements?: import('@gwenjs/schema').GwenImplements
  constantCalls?: readonly import('@gwenjs/schema').GwenConstantCall[]
  definers?: readonly import('@gwenjs/schema').GwenDefiner[]
  features?: readonly GwenModuleFeature[] | ((options: Options) => readonly GwenModuleFeature[])
  setup(options: Options, gwen: GwenKit): void | Promise<void>
  validate?(options: Options): readonly GwenConfigIssue[]
  modules?(options: Options): GwenBroughtModules | Promise<GwenBroughtModules>
}

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false
interface Options { mixer: { volume: number; muted: boolean } }
export const definition: Equal<GwenModuleDefinition<Options>, EngineDefinition<Options>> = true
```

`constantCalls` liste les appels du module qui prennent des données constantes, voir [`GwenConstantCall`](./schema#constant-calls). Ce sont des données, lues sans exécuter `setup`. Une entrée fausse, ou un nom utilisé deux fois, est un problème `APP:CONFIG_INVALID` avec son chemin, par exemple `<module>.constantCalls.0.argument`. `GwenApp.constantCalls` liste les règles. `@gwenjs/vite` exécute `check` à la construction du jeu : voir [Appels à données constantes](../kit/constant-calls).

`definers` liste les fonctions du paquet du module qui fabriquent ce que fabrique une fonction de GWEN, voir [`GwenDefiner`](./schema#definers) : `gwen()` donne `definers` au build.

#### GwenKit

L'API de build passée à `setup()` :

| Méthode | But |
|--------|---------|
| `addPlugin(declaration)` | Déclare un plugin runtime : { src, export?, name?, options?, optionsFrom?, requires?, provides?, devOnly? } |
| `addAutoImports(imports)` | Déclare des utilitaires auto-importés |
| `addVitePlugin(plugin)` | Ajoute un plugin Vite au build |
| `addSourceTransform(transform)` | Enregistre une transformation de build nommée `<namespace>:<transform>` |
| `extendViteConfig(fn)` | Étend la configuration Vite |
| `hook(event, fn)` | S'abonne à un événement de build |
| `options` | Accède aux options de config résolues |

`optionsFrom` remplace `options` quand les options du plugin vivent dans `gwen.config`. Une chaîne est une clé de premier niveau : l'entrée générée passe `gwenConfig[clé] ?? {}` à la fabrique à l'exécution. Une table `{ champ: clé }` passe `{ champ: gwenConfig[clé] }` ; un champ dont la clé n'a pas de valeur reste `undefined`. Ne mettez pas `options` et `optionsFrom` ensemble : `kit.addPlugin()` lève `APP:PLUGIN_NOT_DECLARATIVE`, comme pour une chaîne vide, une table vide ou une valeur qui n'est pas une chaîne.

#### GwenBuildHooks

Événements de hook de build disponibles :

| Événement | Quand |
|---|---|
| `'build:before'` | Avant le début du build |
| `'build:done'` | Après la fin du build |
| `'module:before'` | Avant le setup d'un module |
| `'module:done'` | Après le setup d'un module |

#### AutoImport

```ts check
import type { AutoImport as EngineAutoImport } from '@gwenjs/kit'

interface AutoImport {
  name: string   // Nom d'export du module source
  from: string   // Paquet npm ou chemin
  as?: string    // Remplace le nom utilisé à l'auto-import
}

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false
export const autoImport: Equal<AutoImport, EngineAutoImport> = true
```
