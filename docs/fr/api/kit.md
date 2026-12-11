---
title: "@gwenjs/kit"
description: "Référence API pour @gwenjs/kit."
---

# @gwenjs/kit

`pnpm add @gwenjs/kit`

Système de plugins et de modules pour étendre GWEN. Fournit des utilitaires pour créer des modules réutilisables, des auto-imports et des intégrations au moment du build.

`@gwenjs/kit` exporte aussi `getCurrentScope`, `useLogger`, `useErrorReporter`, `usePerfMark`, `GwenModuleDefinitionError`, `tryUseEngine`, `EngineSlot`, `GwenContextError`, `KitErrorCodes`, `GwenContextErrorCodes`, `GWEN_CONTEXT_BOUNDARIES` et `GwenContextBoundary`.

`GwenContextError(code, composable, options?)` nomme le composable et `validContexts`. `GWEN_CONTEXT_BOUNDARIES` associe chaque code à ces sites d'appel. `tryUseEngine()` retourne le moteur que `useEngine()` retourne, ou `undefined` là où cet appel lance `CORE:OUTSIDE_ENGINE_CONTEXT`. Il ne lance jamais.

## Composables d'observabilité

`useLogger()` et `usePerfMark()` lisent le logger du moteur du scope actif. `useErrorReporter().report` lance une `GwenError` (code `NAMESPACE:REASON`, cause facultative) et n'écrit aucun log.

`useLogger()` s'appelle dans une fabrique `defineSystem()`, `defineActor()` ou `defineScene()`, ou dans le `setup()` d'un plugin. Il retourne le logger du moteur, étiqueté `<type>:<nom>` (par exemple `system:Mover` ou `plugin:audio`). Sans nom, l'étiquette utilise l'id du scope.

Hors de tout scope, y compris après un `await` dans le `setup()` d'un plugin, il lance `GwenContextError` avec le code `CORE:OUTSIDE_ENGINE_CONTEXT`. `useErrorReporter()` et `usePerfMark()` font de même.

```ts
import { defineSystem } from '@gwenjs/core/system'
import { useLogger } from '@gwenjs/kit'

export const mover = defineSystem('Mover', () => {
  const log = useLogger()
  log.info('ready')
})
```

## Définition de plugins

### definePlugin(declaration?, factory)

**Signature:**
```ts
// 1. Ni services ni options
function definePlugin<TPlugin extends GwenPluginDefinition<never>>(
  factory: () => ExactPlugin<TPlugin>
): GwenPluginFactory<void, TPlugin & GwenDeclaredPlugin<never>>

// 3. Des options, avec ou sans services (`provides` peut valoir `[]`)
function definePlugin<O extends object, const K extends GwenPluginServiceKey, TPlugin extends GwenPluginDefinition<K>>(
  declaration: GwenPluginDeclaration<O, K>,
  factory: (options: Readonly<O>) => ExactPlugin<TPlugin>
): GwenPluginFactory<GwenPluginOptionsInput<O>, TPlugin & GwenDeclaredPlugin<K>>

// 2. Des services, sans options
function definePlugin<const K extends GwenPluginServiceKey, TPlugin extends GwenPluginDefinition<K>>(
  declaration: { readonly provides: readonly K[]; readonly extensionApi?: GwenExtensionApi },
  factory: () => ExactPlugin<TPlugin>
): GwenPluginFactory<void, TPlugin & GwenDeclaredPlugin<K>>
```

**Description.** Crée une fabrique de plugin. Le premier argument, optionnel, déclare les clés de service que le plugin fournit, ses options (`defaults`, `validate` optionnel) et un `extensionApi` optionnel. La fabrique reçoit les options résolues et gelées, c'est-à-dire `defaults` fusionné sur un niveau avec l'argument de l'appelant, et retourne une définition de plugin. `definePlugin` écrit `provides` et `validateOptions` dessus, et `extensionApi` quand la déclaration le porte. Les seules clés du retour de la factory sont `name`, `setup(engine)`, `teardown`, `onError`, `requires` et `hot`. Toute autre clé est une erreur de type, et `engine.use()` rejette un callback de frame comme `onUpdate` avec `CORE:PLUGIN_INVALID_SHAPE`. Enregistrez le travail de frame avec `engine.hooks.hook` dans `setup`. Une erreur de `setup()` n'est pas enveloppée : elle est publiée en `CORE:PLUGIN_SETUP_ERROR`, puis `engine.use()` rejette avec l'erreur d'origine. `createExtensionRegistry`, `isExtensionApiCompatible`, `ExtensionRegistry` (type), `optionalService` et `watchService` s'importent aussi depuis `@gwenjs/kit/plugin`.

### createExtensionRegistry({ name })

**Signature :**
```ts
function createExtensionRegistry<T>(opts: { readonly name: string }): ExtensionRegistry<T>
```

**Description.** Retourne un registre de contributions d'extension. Il ne lit aucun contexte ambiant : une base en crée un dans `setup`, pour chaque moteur. `register(owner, item)` retourne un disposer idempotent. `forEach` et `invokeEach` parcourent les items présents au début du passage, dans cet ordre. Un dispose pendant le passage saute un item pas encore visité. `invokeEach(errors, failureCode, fn)` ne relance jamais : un item qui lance émet un événement `error` sur `errors` et cet enregistrement est disposé.

### isExtensionApiCompatible(required, actual)

**Signature :**
```ts
function isExtensionApiCompatible(required: GwenExtensionApi, actual: GwenExtensionApi | undefined): boolean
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

**Exports :** `defineGwenModule`, `validateGwenModule`, `GwenModuleDefinitionError`, `GwenModule` (type), `GwenModuleDefinition` (type), `GwenKit` (type), `GwenBuildHooks` (type), `GwenBaseConfig` (type)

**Usage :**
```ts
import { defineGwenModule } from '@gwenjs/kit/module'
import type { GwenKit, GwenModule } from '@gwenjs/kit/module'
```

### defineGwenModule(definition)

**Signature:**
```ts
function defineGwenModule<Options extends object = Record<string, unknown>>(
  definition: {
    meta: { name: string; configKey: string }
    defaults?: Partial<Options>
    setup(options: Options, gwen: GwenKit): void
  }
): GwenModule<Options>
```

**Description.** Définit un module GWEN — un plugin de build qui ajoute des auto-imports, des plugins runtime, des plugins Vite, et des augmentations de types.

**Paramètres:**
| Paramètre | Type | Description |
|---|---|---|
| `definition.meta.name` | `string` | Identifiant du module (ex. `'@my-scope/module'`) |
| `definition.meta.configKey` | `string` | Clé dans `gwen.config.ts` pour les options |
| `definition.meta.coreBuild` | `{ id: string }` | Build du cœur dont le module a besoin, ex. `{ id: 'physics2d' }` (optionnel ; absent = le build sans physique) |
| `definition.defaults` | `Partial<Options>` | Valeurs par défaut des options (optionnel) |
| `definition.setup` | `function` | Appelé avec les options résolues et l'API GwenKit |

**Retourne:** `GwenModule<Options>` — à exporter comme export par défaut du fichier module.

**Validation.** `defineGwenModule()` vérifie la définition et lève `GwenModuleDefinitionError` (`KIT:MODULE_INVALID`). `fields` liste chaque chemin en échec : `meta` (objet manquant), `meta.name` (absent, vide ou entouré d'espaces ; `:` est permis), `meta.configKey` et `meta.version` (pas des chaînes quand ils sont présents), `meta.coreBuild.id` (`meta.coreBuild` n'est pas un objet avec un `id` en chaîne non vide, quand il est présent), `defaults` (pas un objet simple), `setup` (pas une fonction), `validate` (pas une fonction quand elle est présente). `meta.name` est obligatoire. C'est un changement cassant par rapport aux versions précédentes, où une définition sans nom se chargeait.

**Exemple:**
```ts
import { defineGwenModule } from '@gwenjs/kit/module'

export default defineGwenModule<{ volume?: number }>({
  meta: { name: '@my-org/audio', configKey: 'audio' },
  defaults: { volume: 1 },
  setup(options, gwen) {
    gwen.addPlugin({ src: "@my-org/audio", export: "AudioPlugin", options: { volume: options.volume } })
    gwen.addAutoImports([{ name: 'useAudio', from: '@my-org/audio' }])
  },
})
```

## Types

### GwenModule

**Signature:**
```ts
type GwenModule<Options extends object = Record<string, unknown>> =
  GwenModuleDefinition<Options>
```

**Description.** Instance de module résolue, retournée par `defineGwenModule()`. Structurellement identique à `GwenModuleDefinition`.

### GwenModuleDefinition

**Signature:**
```ts
interface GwenModuleDefinition<Options extends object = Record<string, unknown>> {
  meta: { name: string; configKey?: string; version?: string; coreBuild?: { id: string } }
  defaults?: DeepPartial<Options>
  setup(options: Options, gwen: GwenKit): void | Promise<void>
  validate?(options: Options): readonly GwenConfigIssue[]
}
```

**Description.** Définition passée à `defineGwenModule()`. `validate` est facultatif.

### GwenKit

**Signature:**
```ts
interface GwenKit {
  modules: Map<string, GwenModule>;
  plugins: Map<string, PluginDef>;
  registerModule(module: GwenModule): void;
  registerPlugin(plugin: PluginDef): void;
}
```

**Description.** Registre du kit gérant tous les modules et plugins.

| Méthode | But |
|---------|-----|
| `addSourceTransform(transform)` | Enregistre une transformation de build nommée `<namespace>:<transform>` |

`optionsFrom` remplace `options` quand les options du plugin vivent dans `gwen.config`. Une chaîne est une clé de premier niveau : l'entrée générée passe `gwenConfig[clé] ?? {}` à la fabrique à l'exécution. Une table `{ champ: clé }` passe `{ champ: gwenConfig[clé] }` ; un champ dont la clé n'a pas de valeur reste `undefined`. Ne mettez pas `options` et `optionsFrom` ensemble : `kit.addPlugin()` lève `APP:PLUGIN_NOT_DECLARATIVE`, comme pour une chaîne vide, une table vide ou une valeur qui n'est pas une chaîne.

### GwenBuildHooks

**Signature:**
```ts
interface GwenBuildHooks {
  'app:config': Hook<(config: ResolvedGwenConfig) => void | Promise<void>>;
  'app:resolved': Hook<(config: ResolvedGwenConfig) => void | Promise<void>>;
  'module:register': Hook<(module: GwenModule) => void | Promise<void>>;
  'plugin:setup': Hook<(plugin: PluginDef) => void | Promise<void>>;
}
```

**Description.** Hooks de build disponibles pour les plugins et modules.

### AutoImport

**Signature:**
```ts
interface AutoImport {
  name: string;
  from: string;
  imports?: string[];
}
```

**Description.** Règle d'auto-import pour les fonctionnalités d'auto-import du système de build.

| Propriété | Type | Description |
|---|---|---|
| `name` | `string` | Nom d'export |
| `from` | `string` | Chemin du module à importer depuis |
| `imports` | `string[]` | Imports spécifiques à inclure (optionnel) |

**Exemple:**
```ts
const autoImports: AutoImport[] = [
  { name: 'useQuery', from: '@gwenjs/core' },
  { name: 'defineSystem', from: '@gwenjs/core' }
];
```
