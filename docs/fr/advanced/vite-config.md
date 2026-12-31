---
title: Étendre Vite
description: Comment étendre la configuration Vite de GWEN sans fichier vite.config.ts.
---

# Étendre Vite

GWEN gère votre configuration Vite en interne via `@gwenjs/vite`. Vous n'avez pas besoin d'un fichier `vite.config.ts`. Étendez plutôt Vite via `gwen.config.ts`.

## CSS global

Utilisez le champ `globalCss` pour injecter des fichiers CSS dans chaque page. Les chemins sont **relatifs à la racine du projet** (là où se trouve `gwen.config.ts`) :

```typescript
// gwen.config.ts
import { defineConfig } from '@gwenjs/app'

export default defineConfig({
  globalCss: ['./src/styles/reset.css', './src/styles/global.css'],
})
```

Ces fichiers sont injectés comme des instructions `import` statiques dans le module d'entrée virtuel, donc Vite les traite via son pipeline CSS normal (PostCSS, CSS Modules, etc.).

## L'optimiseur {#optimizer}

La clé `optimizer` de `gwen.config.ts` dit ce que le build et le serveur de dev remontent. L'optimiseur est actif par défaut.

```ts check
// gwen.config.ts
import { defineConfig } from '@gwenjs/app'

export default defineConfig({
  optimizer: false,
})
```

| Valeur | Ce que font `vite build` et `vite dev` |
|---|---|
| absente, `true`, `{}` | Remontent le tableau de `useQuery([A, B])` dans une constante de module. Lisent une seule fois, avant la boucle, chaque `chunk.get(Def)` d'une boucle de lignes de chunk. |
| `{ debug: true }` | La même chose, et journalisent chaque boucle de lignes de chunk laissée telle quelle. Voir [Boucles ignorées](/fr/advanced/build-pipeline#skipped-loops). |
| `false` | Ne remontent rien : les tableaux de `useQuery` et les appels `chunk.get(Def)` restent là où vous les avez écrits. |

Avec `optimizer: false`, `// @gwen-no-optimize` n'a plus rien à garder tel qu'écrit. Il fait toujours taire l'avertissement [`VITE:HOT_PATH_LOOKUP`](/fr/api/errors#vite-hot-path-lookup). Les autres unités du [pipeline de build](/fr/advanced/build-pipeline), comme les noms et le contexte asynchrone, s'exécutent avec toutes les valeurs.

L'option `gwen({ optimizer })` d'un `vite.config.ts` l'emporte sur cette clé, en entier : les deux ne sont jamais fusionnées. Sans option, la clé s'applique. Sans les deux, l'optimiseur est actif.

Un changement enregistré agit après le redémarrage du serveur de dev. Le navigateur ne reçoit pas la clé. Une valeur erronée échoue avec `APP:CONFIG_INVALID`.

## La racine de Vite {#vite-root}

`vite.root` nomme le dossier de la page. Une valeur relative est lue depuis le dossier courant, comme Vite la lit. Elle change :

- le dossier où Vite lit `index.html` et `public`, et où un build écrit `dist` ;
- une adresse qui commence par `/` : elle part de ce dossier.

Elle ne change pas le dossier du jeu, celui de `gwen.config.ts`. GWEN y lit `src/`, les plugins et modules locaux, `globalCss`, un `src` relatif de plugin et `dist/gwen-manifest.json`, et y écrit `.gwen`. Un jeu qui gardait ses scènes dans `web/src/scenes` les déplace dans `src/scenes`.

Quand `vite.root` est un dossier du jeu, comme `web`, le serveur de dev surveille aussi `gwen.config.ts`, `src` et les dossiers des plugins et modules locaux. Un dossier de plugins ou de modules hors de `src` doit exister au démarrage du serveur. Le serveur de dev sert le dossier du jeu à côté du défaut de Vite. Un `server.fs.allow` que vous écrivez reste tel quel : ajoutez-y le dossier du jeu. Une racine de Vite hors du dossier du jeu n'est pas prise en charge.

## Plugins Vite

Mettez un plugin Vite dans `vite.plugins`. Il s'exécute dans `gwen build` et dans `gwen dev`, comme s'il était écrit après `gwen()` dans un `vite.config.ts`. Un changement de `gwen.config.ts` redémarre le serveur de dev avec les nouveaux plugins.

```ts check
// gwen.config.ts
import { defineConfig } from '@gwenjs/app'

export default defineConfig({
  vite: {
    plugins: [
      {
        name: 'game-title',
        transformIndexHtml: (html: string) => html.replace('%TITLE%', 'My game'),
      },
    ],
  },
})
```

La liste accepte ce que Vite accepte : un plugin, `false`, une liste imbriquée et une promesse.

### Ordre {#order}

1. Les plugins de GWEN.
2. Les plugins des modules : ceux de `addVitePlugin()`, puis ceux de `extendViteConfig()`.
3. Les plugins du jeu, dans `vite.plugins`.

Vite trie ensuite toute la liste selon `enforce` : `'pre'`, puis sans valeur, puis `'post'`. Un plugin du jeu avec `enforce: 'pre'` s'exécute donc avant un plugin de module sans `enforce`. `apply: 'serve'` et `apply: 'build'` réservent un plugin à une seule commande.

Le `setup` d'un module peut s'exécuter plusieurs fois dans une commande, et chaque exécution crée de nouveaux plugins. Seuls les plugins de la dernière exécution servent. Ne faites aucun effet de bord dans `setup` : mettez-le dans un hook du plugin.

Vite lit sa liste de plugins avant de donner sa `root`. GWEN lit cette liste depuis le dossier courant. Avec un `vite.config.ts` lancé depuis un autre dossier, nommez le dossier du jeu : `gwen({ root })` (voir [`@gwenjs/vite`](/fr/api/vite#gwen-options)). Sans lui, un plugin du jeu ou d'un module que Vite exécuterait est laissé de côté : le build et le serveur de dev échouent avec `VITE:PROJECT_ROOT_MISMATCH`, et `vite preview` avertit.

## Depuis un module

Si vous créez un [module GWEN](/fr/kit/custom-module), utilisez `gwen.extendViteConfig()` et `gwen.addVitePlugin()` :

```typescript
import { defineGwenModule } from '@gwenjs/kit/module'

export default defineGwenModule({
  meta: { name: '@my-scope/gwen-assets' },
  setup(options, gwen) {
    gwen.extendViteConfig(config => ({
      resolve: {
        alias: { '~assets': './src/assets' },
      },
    }))

    gwen.addVitePlugin(myVitePlugin())
  },
})
```

Les plugins ajoutés via `gwen.addVitePlugin()` sont insérés **avant** le tableau `vite.plugins` de l'utilisateur (voir [Ordre](#order)).
