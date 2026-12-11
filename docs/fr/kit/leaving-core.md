---
title: Sortir un plugin du core
description: Comment un plugin cesse d'importer le code de @gwenjs/core, et ce que ses tests gardent.
---

# Sortir un plugin du core

Un plugin qui importe `@gwenjs/core` est lié au code du moteur. Cette page montre comment un plugin déplace ses imports vers `@gwenjs/schema` et vers les entrées moteur `#gwen/<x>`, et ce que ses tests gardent.

## Pourquoi {#why}

Un plugin a besoin du moteur de deux façons : les noms de ses contrats (types, classes d'erreur, ids d'entité) et les fonctions qu'il appelle à l'exécution (`useEngine`, `defineSystem`, `onCleanup`). Les contrats vivent dans `@gwenjs/schema`, un paquet sans code moteur. Les fonctions viennent d'entrées moteur : des ids de la forme `#gwen/<x>` que le build résout vers un module du core.

Le core ne retire aucun nom pour ce déplacement. Chaque nom qu'un plugin importe encore reste exporté par `@gwenjs/core`, depuis le même sous-chemin, jusqu'à ce que ce plugin ait migré. Déplacez les imports à votre rythme, un fichier à la fois.

## Remplacements {#replacements}

Il y a trois remplacements. Prenez le premier qui convient.

1. **Un type ou une classe d'erreur que `@gwenjs/schema` exporte** vient de `@gwenjs/schema`. Cela couvre `EntityId`, `createEntityId`, `unpackEntityId`, `CoreErrorCodes`, `Types`, `GwenPlugin`, `GwenPluginNotFoundError` et `IGwenLogger`. Un type importé sous le nom `GwenLogger` devient `IGwenLogger`.
2. **Une fonction, ou un type que seul le core exporte**, vient de l'entrée de son sous-chemin. Le tableau donne les six entrées.
3. **Un test garde `@gwenjs/core/testing` et `@gwenjs/core/node`.** Tout autre import du core dans un test passe à une entrée ou au schema. Voir [Tests](#tests).

| Entrée | Résolue vers |
|--------|--------------|
| `#gwen/core` | `@gwenjs/core` |
| `#gwen/bridge` | `@gwenjs/core/bridge` |
| `#gwen/system` | `@gwenjs/core/system` |
| `#gwen/actor` | `@gwenjs/core/actor` |
| `#gwen/scene` | `@gwenjs/core/scene` |
| `#gwen/tween` | `@gwenjs/core/tween` |

Un import garde son nom et change de spécificateur :

```ts check
import type { EntityId, IGwenLogger } from "@gwenjs/schema";
import { CoreErrorCodes, unpackEntityId } from "@gwenjs/schema";
import { onCleanup, useEngine } from "#gwen/core";
import type { GwenEngine } from "#gwen/core";
import { defineSystem } from "#gwen/system";

export const parts = [CoreErrorCodes, unpackEntityId, onCleanup, useEngine, defineSystem];
export type Parts = { id: EntityId; engine: GwenEngine; log: IGwenLogger };
```

Un id absent du tableau n'est pas une entrée. `#gwen/internal` ne se résout pas, et la vérification des docs échoue sur un extrait qui l'importe.

Le plugin de build GWEN résout les entrées dans une app. Le build de la bibliothèque du plugin n'a pas de plugin GWEN : il rejette `#gwen/system` en nommant l'id. Donnez à ce build la liste d'alias qu'exporte `@gwenjs/vite` : `engineEntryAliases()` renvoie une ligne `resolve.alias` par entrée, et le fichier construit importe alors `@gwenjs/core/system`.

## Types de l'éditeur {#editor-types}

L'éditeur a besoin des déclarations de module des six entrées. `@gwenjs/vite/virtual` les contient, à côté de celles de `virtual:gwen/*`. Listez-le dans `types` de `tsconfig.json` :

```json
{
  "compilerOptions": {
    "types": ["@gwenjs/vite/virtual"]
  }
}
```

Chaque entrée exporte alors ce qu'exporte son module du core, avec les mêmes types.

## Manifeste {#manifest}

Le manifeste du plugin dit trois choses sur le core :

- `@gwenjs/core` reste un peer, sur `CORE_RANGE` (`^1.0.0-alpha.0`).
- `@gwenjs/core` est aussi une entrée de `devDependencies`, épinglée à une version exacte.
- `@gwenjs/core` n'est pas dans `dependencies`, et le manifeste n'a pas de champ `imports`. Les ids `#gwen/<x>` ne sont pas des imports de paquet Node : le plugin de build GWEN ou la liste d'alias les résout.

```json
{
  "peerDependencies": {
    "@gwenjs/core": "^1.0.0-alpha.0"
  },
  "devDependencies": {
    "@gwenjs/core": "1.0.0-integration.20261201082923.gd69acf0"
  }
}
```

## Conformité {#conformance}

Lancez les vérifications statiques du dépôt du plugin :

```sh
pnpm exec gwen-conformance check
```

La vérification `imports` lit `#gwen/<x>` comme un import de sa cible. Le peer du core reste utilisé quand `src` n'importe que des entrées et le schema : pas de `PEER_UNUSED`, pas de `IMPORT_UNDECLARED`. [Conformité des plugins](/fr/kit/plugin-conformance#imports) liste les entrées qu'un fichier `src` peut importer.

## Tests {#tests}

Un fichier de test peut importer `@gwenjs/core/testing` et `@gwenjs/core/node`. Ce sont les deux entrées du core réservées aux tests, et elles restent telles quelles :

```ts check
import { createEngine } from "@gwenjs/core/node";
import { createRealEngine } from "@gwenjs/core/testing";

export const openers = [createEngine, createRealEngine];
```

Un paquet de plugin placé dans `node_modules`, dont le fichier construit importe `#gwen/system`, demande plus que la liste d'alias. Vitest confie un tel paquet à Node, et Node rejette l'id avec `Package import specifier "#gwen/system" is not defined`. Listez le paquet dans `server.deps.inline` : Vite le charge et les alias s'appliquent :

```ts check
// vitest.config.ts
import { defineConfig } from "vitest/config";
import { engineEntryAliases } from "@gwenjs/vite";

export default defineConfig({
  resolve: { alias: engineEntryAliases() },
  test: { server: { deps: { inline: ["@gwenjs/renderer-core"] } } },
});
```

Ajoutez chaque dépendance dont le fichier construit importe une entrée moteur. `@gwenjs/renderer-core` en est une.
