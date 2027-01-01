---
title: Conformité des plugins
description: Ce que vérifie @gwenjs/plugin-conformance, les fichiers qu'un dépôt de plugin ajoute, et comment sa CI appelle le workflow de conformité réutilisable.
---

# Conformité des plugins

`@gwenjs/plugin-conformance` vérifie qu'un dépôt de plugin suit les règles du framework. Cette page liste ce qu'il vérifie, ce qu'un dépôt de plugin ajoute, comment le job de CI l'appelle, et où chaque code d'erreur est expliqué.

## Vue d'ensemble {#overview}

Le paquet a quatre parties.

- Les vérifications statiques, lancées par la commande `gwen-conformance`.
- Les vérifications runtime. `describePluginConformance`, de `@gwenjs/plugin-conformance/vitest`, les enregistre dans la suite de tests du plugin. `runPluginConformance`, de `@gwenjs/plugin-conformance/runtime`, renvoie les mêmes constats sous forme de données.
- Le workflow réutilisable `plugin-conformance.yml`, qui lance les deux parties en CI.
- La [suite de dessin](#drawing), pour un renderer. Le workflow ne la lance pas.

Le paquet vit dans le monorepo gwen. C'est un outil de développement, pas un plugin runtime : un dépôt de plugin le déclare dans `devDependencies`.

La racine du paquet exporte aussi `runComposableSurfaceSuite`. Voir [Tester la surface des composables](/fr/kit/custom-plugin#tester-la-surface-des-composables) pour cette suite. Le [README du paquet](https://github.com/gwenjs/gwen/blob/v1-alpha/packages/plugin-conformance/README.md) est la référence complète.

## Fichiers qu'un dépôt de plugin ajoute {#files}

Un dépôt de plugin ajoute sept éléments.

1. Une entrée `devDependencies` pour `@gwenjs/plugin-conformance`, figée sur une version exacte. Le plugin de test `.github/selftest/plugin` la fige à la même version que `@gwenjs/core`, `@gwenjs/kit` et `@gwenjs/schema`.
2. `public-api.snap.json` à la racine du dépôt. Compilez le paquet, puis lancez `gwen-conformance check --write` pour l'écrire. Une seconde écriture ne change aucun octet.
3. Un texte de README qui nomme chaque nom du snapshot. La vérification `readme` veut chaque nom comme identifiant entier.
4. `tests/plugin.conformance.test.ts`, avec le contenu ci-dessous.
5. Le bloc `gwen` de `package.json`. Mettez `"type": "plugin"`. Ajoutez `hookNamespace` quand le plugin a des hooks, `errorPrefix` (un préfixe en majuscules comme `TINT`) pour les codes d'erreur du plugin, et `provides` et `requires` quand il en a. La ligne runtime `RD1` compare `provides` et `requires` avec les fabriques du plugin.
6. Un `pnpm-lock.yaml` commité. Avec `stack: true`, le job passe `--lockfile-base HEAD` et compare le lockfile avec le commit.
7. Le job `conformance`, listé dans les `needs` du job `ci-status`. Voir [Le workflow réutilisable](#workflow).

Le fichier de test tient en trois lignes :

```ts check
import { describePluginConformance } from "@gwenjs/plugin-conformance/vitest";

describePluginConformance({ packageName: "@scope/plugin", factories: [{ export: "Plugin" }] });
```

Le bloc `gwen` ressemble à ceci :

```json
{
  "gwen": {
    "type": "plugin",
    "hookNamespace": "myplug",
    "provides": ["myplug:service"]
  }
}
```

Le dossier `.github/selftest/plugin` du dépôt gwen est un exemple complet. Il contient un `package.json` avec `gwen.type`, le fichier de test ci-dessus et un `public-api.snap.json`.

Un paquet qui exporte `./module` peut ajouter `"moduleOptional": true` à ce bloc : son module est alors facultatif. Un jeu peut importer le paquet par valeur sans lister ce module, quand chaque dépendance pair requise qui a un module est installée. `@gwenjs/app` et ses dépendances ne comptent pas. Sinon le build échoue avec `VITE:MODULE_NOT_LISTED`. Toute valeur autre que `true` compte comme absente.

Un lancement avec la stack peut écrire une URL de registre local dans le lockfile. Avant chaque push, lancez `git grep -n 127.0.0.1 -- pnpm-lock.yaml package.json .npmrc`. La commande ne doit rien afficher.

## Le workflow réutilisable {#workflow}

Appelez le workflow depuis un job nommé `conformance`. Le job est un statut obligatoire.

```yaml
jobs:
  conformance:
    uses: gwenjs/gwen/.github/workflows/plugin-conformance.yml@v1-alpha
```

Un SHA de commit complet de gwenjs/gwen est aussi accepté comme ref. `scripts/check-governance.mjs` du dépôt gwen échoue sur une ligne `uses:` dont la ref n'est pas un SHA de commit complet, sauf pour les chemins `./`. Un dépôt qui lance la même vérification fige le workflow par SHA. Écrivez le SHA du commit voulu à la place du paramètre fictif :

```yaml
jobs:
  conformance:
    uses: gwenjs/gwen/.github/workflows/plugin-conformance.yml@<full-commit-sha>
```

La ref après `@` choisit le fichier du workflow. L'entrée `gwen-ref` choisit la stack : le job lit `scripts/stack` à cette ref et télécharge les tarballs du dernier run push vert de `ci.yml` sur cette branche. Un fichier de workflow figé teste donc toujours contre le dernier `v1-alpha` vert. Un workflow figé n'a la [vérification de l'entrée du registre](#workflow) qu'une fois son SHA déplacé vers un commit qui la contient.

### Entrées et secret

Toutes les entrées sont facultatives.

| Nom | Type | Défaut | Rôle |
|-----|------|--------|------|
| `gwen-ref` | string | `v1-alpha` | Ref de gwenjs/gwen pour `scripts/stack`. Un nom de branche quand le run de la stack est recherché. |
| `stack` | boolean | `true` | Installer le framework depuis les tarballs de la stack. `false` installe depuis le lockfile. |
| `stack-from-current-run` | boolean | `false` | Prendre `stack-tarballs` dans le run de workflow courant. Le test interne de gwen l'utilise. |
| `profile` | string | `plugin` | Profil de `gwen-conformance`, `plugin`, `package` ou `kit`. |
| `publish` | string | `""` | Noms de dépôts de gwenjs, séparés par des espaces, publiés dans le registre jetable avant l'installation. Avec la stack seulement. |
| `node-version` | string | `"22"` | Version de Node.js. |
| `working-directory` | string | `"."` | Dossier du paquet, relatif à la racine du dépôt. |
| `repository` | string | `""` | Dépôt à récupérer, sous la forme `owner/name`. Vide récupère le dépôt appelant. Le job matriciel de gwen l'utilise. |
| `ref` | string | `""` | Ref de ce dépôt. Vide est sa ref par défaut. Le job matriciel de gwen passe `integration/hooks`. |
| `stack-token` (secret) | secret | `github.token` | Jeton qui peut lire les actions de gwenjs/gwen. Le secret est facultatif. |

Le workflow définit `permissions: contents: read`. Le job expire après dix minutes.

### Ce que fait le job

Le job s'arrête aussitôt quand `profile` n'est ni `plugin`, ni `package`, ni `kit`, ou quand un nom de `publish` ne correspond pas à `[A-Za-z0-9-]+`. Ensuite :

- Avec `stack: true`, il récupère `scripts/stack` de gwenjs/gwen et cherche le dernier run push vert de `ci.yml` sur `gwen-ref`. Une liste de runs de GitHub peut être périmée : il lit donc dans git les 60 derniers commits de la branche et demande le run de chaque commit. Il s'arrête avec `old answer of GitHub` quand un commit a une vérification GitHub Actions et aucun run push. Il télécharge `stack-tarballs` depuis ce run. Dans le registre jetable que sert `scripts/stack/registry.mjs`, il lance `pnpm build` et `pnpm exec gwen-conformance check --profile "$PROFILE" --lockfile-base HEAD`. Pour les profils `plugin` et `kit`, il lance ensuite `pnpm test` et `pnpm run --if-present test:wasm`. Quand `publish` est défini, chaque dépôt nommé est d'abord compilé et publié dans ce registre, et le job retire les entrées `@gwenjs` de `pnpm-lock.yaml` avant l'installation. Les autres entrées restent.
- Avec `stack: false`, il lance `pnpm install --frozen-lockfile` et `pnpm build`. Puis il lance la même vérification sans `--lockfile-base`, et les mêmes tests pour les profils `plugin` et `kit`. Il n'utilise pas `publish`.

Avec `stack: true` et sans `repository`, une étape de plus tourne après les tests : « Check the registry entry ». [gwenjs/modules](https://github.com/gwenjs/modules) est le registre des paquets gwen. L'étape compare `provides`, `requires` et `hookNamespace` du champ `gwen` de votre `package.json` avec l'entrée de votre paquet dans ce registre, sur la branche `integration/hooks`. L'entrée est dans `registry.json`, ou dans `pending.json` pour un paquet qui n'est pas encore sur npm ; un paquet sans entrée passe.

Quand les deux diffèrent, le job n'échoue que dans la pull request qui change le champ. Tout autre run avec un écart reçoit un avertissement. Pour changer une valeur, ouvrez d'abord une pull request sur gwenjs/modules, branche `integration/hooks`, qui écrit la nouvelle valeur dans l'entrée ; une fois fusionnée, relancez le job, et fusionnez votre plugin après elle. gwen installe les deux branches ensemble : le job stack de sa propre CI est donc rouge entre les deux fusions. Gardez ce temps court.

Quand gwenjs/modules ne peut pas être lu, un avertissement dit `not compared` : rien n'a été comparé et le job n'échoue pas pour cela. L'étape lit ce dépôt sans jeton : une pull request depuis un fork a la même vérification. Avec `stack: false`, il n'y a aucune comparaison.

Ajoutez `conformance` aux `needs` du job `ci-status` de votre dépôt. gwen fait de même pour son propre test interne dans `.github/workflows/ci.yml`.

## La commande gwen-conformance {#cli}

```sh
pnpm exec gwen-conformance check [--profile plugin|package|framework|kit] [--write] [--lockfile-base <ref>]
```

Le profil par défaut est `plugin`. Chaque option peut être donnée une fois, dans n'importe quel ordre. `--write` réécrit `public-api.snap.json` depuis le build avant que les vérifications le comparent. `--lockfile-base` prend une ref git. La valeur est obligatoire, elle ne doit pas être vide ni commencer par `-`. Le profil `kit` exécute toutes les vérifications de `plugin`, `kit-entries` et `kit-names`, mais `gwen.type` vaut `"kit"`, un kit importe les plugins par leurs entrées publiques, aucun kit n'importe un kit et aucun plugin n'importe un kit.

La commande affiche une ligne par constat, puis une ligne de bilan :

```text
<code> <file>:<line> <message>
CONFORMANCE: <n> findings (<k> checks)
```

Le fichier et la ligne sont omis quand un constat n'en a pas. Le code de sortie est 0 quand `n` vaut 0 et 1 quand `n` est supérieur à 0. Il vaut 2 pour une commande inconnue, une option inconnue, une option répétée, une valeur de `--profile` invalide, ou une valeur de `--lockfile-base` invalide. Une ref `--lockfile-base` qui ne se résout pas n'est pas une erreur d'usage : c'est un constat `INVALID_SPEC`, et le code de sortie est 1.

Le profil `package` sert à un paquet qui n'est pas un plugin. Il exécute `exports`, `snapshot-values`, `snapshot-types`, `publint`, `attw`, `readme`, `manifest` et `lockfile` quand `--lockfile-base` est défini. Le profil `package` ignore `imports`, `augment`, `hooks`, `error-prefix`, `test-mocks`, `peers`, `side-effects`, `module-types`, `kit-entries`, `kit-names`, `compiled` et `free-names`, qui sont les règles d'un plugin ou d'un kit. Le workflow ne lance pas `pnpm test` pour le profil `package`. `gwenjs/cli` l'utilise.

Le profil `framework` n'exécute que `peers`. Sur `@gwenjs/physics2d`, `@gwenjs/physics3d`, `@gwenjs/physics-core`, `@gwenjs/renderer-core` et `@gwenjs/camera-core`, un paquet du framework dans `dependencies` ou `optionalDependencies` est `CONFORMANCE:PEER_RANGE`, sauf `@gwenjs/math`. Sur un paquet qui n'est pas privé, une épingle exacte (`workspace:*` ou une version fixe) d'un paquet du framework a le même code. `workspace:^` et une plage semver passent. Un peer n'a pas besoin d'une devDependency.

## Vérifications statiques {#static-checks}

Les vérifications s'exécutent dans l'ordre de ce tableau. Le rapport ne liste que les vérifications exécutées. `publint`, `attw`, les vérifications du snapshot, `readme`, `side-effects`, `module-types`, `kit-entries`, `compiled` et `free-names` ne s'exécutent que lorsque `exports` n'a aucun constat. Un plugin ou un kit non compilé par `gwenLibrary()` passait avant, et reçoit maintenant `CONFORMANCE:NOT_COMPILED`.

| Vérification | Ce qu'elle contrôle | Profil |
|--------------|---------------------|--------|
| `exports` | Chaque cible chaîne commence par `./` et désigne un fichier du paquet. `types` est la première clé d'un objet de conditions. Les entrées `./internal` sont refusées. Les profils `plugin` et `kit` exigent aussi `.` et `./module`. | `plugin`, `package`, `kit` |
| `snapshot-values` | Les valeurs de `public-api.snap.json` égalent les valeurs des types compilés de chaque sous-chemin. Une valeur qui commence par un seul `_` est un export privé. | `plugin`, `package`, `kit` |
| `snapshot-types` | Les types de `public-api.snap.json` égalent les types compilés. Rien n'est écrit sans `--write`. | `plugin`, `package`, `kit` |
| `publint` | `publint --strict` ne signale aucun message. Les avertissements comptent comme des erreurs. | `plugin`, `package`, `kit` |
| `attw` | `attw --profile esm-only` ne signale aucun problème sur le tarball que fait `npm pack --ignore-scripts`. Les scripts de cycle de vie ne s'exécutent pas : compilez d'abord le paquet. | `plugin`, `package`, `kit` |
| `readme` | Chaque nom du snapshot apparaît dans `README.md` comme identifiant entier. | `plugin`, `package`, `kit` |
| `imports` | Chaque import de `src` et des tests est dans la liste autorisée. Dans `dist`, seul un spécificateur avec un segment `internal` ou `wasm` est signalé. Voir [Imports](#imports). | `plugin`, `kit` |
| `augment` | Aucun `declare module` ne nomme un paquet du framework autre que `@gwenjs/schema`. Aucune clé `GwenProvides` ne duplique une clé que le framework ou une base déclare déjà. | `plugin`, `kit` |
| `hooks` | `gwen.hookNamespace` est un nom valide et non réservé. Chaque hook déclaré commence par `<hookNamespace>:`. Chaque hook émis est déclaré. | `plugin`, `kit` |
| `error-prefix` | Quand `gwen.errorPrefix` est défini : c'est un nom en majuscules (`^[A-Z][A-Z0-9_]*$`), ce n'est ni le `errorPrefix` d'une base installée de `gwen.extends` ni un préfixe d'un autre paquet dans `GWEN_ERROR_NAMESPACES`, et chaque littéral de code (`new <X>Error("PREFIX:CODE")`) d'un fichier `src` qui n'est pas un test a ce préfixe. | `plugin`, `kit` |
| `test-mocks` | Un fichier de test ne fait aucun appel `mock` ou `doMock` de `vi` sur un paquet `@gwenjs/` autre que le paquet lui-même, et une config vitest ou vite ne définit aucun alias `@gwenjs/`. | `plugin`, `kit` |
| `peers` | Les `peerDependencies` portent la plage du framework, et les `dependencies` ne contiennent aucun paquet du framework, sauf `@gwenjs/math`. Une entrée `devDependencies` du framework est une version exacte. Chaque peer déclaré est utilisé dans `src`. | `plugin`, `kit` |
| `side-effects` | `sideEffects` de `package.json` vaut `false` ou une liste de fichiers. Le bundle d'un fichier qui importe seulement une entrée de code ne garde aucun code du paquet, sauf les fichiers listés. Seul le code des scripts est vérifié, pas le CSS. Le profil `kit` refuse aussi un `define*` conservé : un appel d'un `define*` de `#gwen/*` ou `@gwenjs/*` qui s'exécute à l'import et reste dans le bundle, même dans un fichier listé. `./module` n'est pas lu, et `defineGwenModule` n'est pas refusé. Écrivez `/* @__PURE__ */` avant l'appel. Un appel écrit dans une fonction n'est pas lu. | `plugin`, `kit` |
| `module-types` | Un fichier module qui importe le `./module` compilé et renvoie un appel de ce module émet ses déclarations : `./module` exporte les types de l'appel. | `plugin`, `kit` |
| `kit-entries` | Suit les imports relatifs de chaque entrée de code de `exports`, dans les `.js` et `.d.ts` compilés. Chaque paquet qu'une entrée atteint est dans `peerDependencies` ou `dependencies`. Dans son `.js`, `.` n'atteint un peer optionnel que derrière `import()`, et n'atteint ni `#gwen/visual` ni `#gwen/hud`. Ses types ne nomment aucun peer optionnel. `./module` charge ses peers optionnels seulement derrière `import()`. Aucune autre entrée n'exige deux peers optionnels ou plus. `./module` apporte un paquet obligatoire (par un import `<paquet>/module` ou un slot de `modules()`) seulement si une autre entrée l'importe ; la vérification exécute le `./module` compilé pour lire ses slots. Un paquet déclaré peer obligatoire et importé par le code du jeu est permis : un choix humain. Non suivis : un fichier absent, un import de soi, un `import()` calculé. Une entrée `*` et un alias `#` du paquet sont lus seulement pour savoir ce que le kit importe. | `kit` |
| `kit-names` | Chaque nom qu'un jeu partage a le préfixe `<gwen.hookNamespace>:` ; le nom d'un plugin peut être l'espace de noms seul. Elle lit les fichiers script de `src`, sauf les tests : la chaîne donnée à un `define*` de `#gwen/*` ou `@gwenjs/*` (premier argument, ou `name` d'un premier objet), le `name` que renvoie la fabrique de `definePlugin` ou de `defineRendererService`, la clé de `engine.provide` (ou de `provide` sur le premier paramètre d'un `setup`), et `name` et `provides` de `addPlugin`. Elle lit aussi `gwen.provides`. `defineAsset`, `defineCollisions`, `defineGwenModule`, `definePhysicsModule` et `definePrefab` ne donnent pas de nom. Un nom qui n'est pas un littéral n'est pas vu, ni les clés d'action de `defineInputSchema` : écrivez leur préfixe vous-même. | `kit` |
| `compiled` | Chaque script compilé qu'`exports` atteint (imports relatifs, motifs et alias `#`) a été compilé par [`gwenLibrary()`](/fr/kit/publish-a-kit) : aucun nom, `deps` ou contexte asynchrone ne manque. La règle est celle de `@gwenjs/vite`, une dépendance peer optionnelle, chargée quand un fichier compilé contient un des mots que la règle lit, même dans un commentaire. Un contexte asynchrone ne compte que si un gestionnaire appelle une fonction par son nom après un `await` : une méthode d'objet qui a besoin du moteur, `new Foo()`, `(0, f)()`, un gabarit étiqueté et une fonction déclarée avec `var` dans un bloc imbriqué ne sont pas vus. Un constat pour le paquet. | `plugin`, `kit` |
| `free-names` | Un script compilé qu'`exports` atteint ne lit aucun nom d'une entrée du framework (voir [Imports](#imports)) sans le déclarer ni l'importer. Un jeu n'applique aucun auto-import à `node_modules` : le joueur recevrait une `ReferenceError`. Un constat par nom, à sa première utilisation, avec l'import à écrire. Un nom que seul un module d'un satellite donne, comme `useInput` de `@gwenjs/input`, n'est pas vu. | `plugin`, `kit` |
| `manifest` | `gwen.type` vaut `"plugin"` pour le profil `plugin` et `"kit"` pour le profil `kit`. `license` et un fichier LICENSE sont présents. `gwen.extends`, `gwen.provides` et `gwen.requires` sont bien formés. | `plugin`, `package`, `kit` |
| `lockfile` | Avec `--lockfile-base`, aucun paquet tiers de `pnpm-lock.yaml` n'est ajouté, retiré ou résolu vers d'autres versions. Sans `pnpm-lock.yaml`, ou avec un `lockfileVersion` autre que 9.0, elle signale `INVALID_SPEC`. | `plugin`, `package`, `kit` |

## Vérifications runtime {#runtime-checks}

`describePluginConformance(spec)` enregistre une ligne par vérification et par fabrique. Le titre d'une telle ligne est l'id de la ligne, son nom et l'export entre parenthèses, par exemple `R1 shape (Plugin)`. `R10`, `RD1`, `RB1` et `R12` sont des lignes de paquet : elles s'exécutent une fois et leur titre n'a pas d'export. Les lignes chargent l'entrée compilée nommée dans `exports`, jamais `src`. Compilez le paquet avant que `vitest` démarre.

Une spec plus complète ressemble à ceci :

```ts check
import { CameraCorePlugin } from "@gwenjs/camera-core";
import { describePluginConformance } from "@gwenjs/plugin-conformance/vitest";

describePluginConformance({
  packageName: "@scope/plugin",
  factories: [{ export: "Plugin", options: { speed: 2 }, invalidOptions: { speed: -1 } }],
  frameworkProviders: [CameraCorePlugin],
  variant: "light",
  frames: 5,
  fixture(engine) {
    engine.createEntity();
  },
});
```

| Champ | Rôle |
|-------|------|
| `packageName` | Le `name` de `package.json`. |
| `factories` | Au moins un `{ export, options?, invalidOptions? }`. Chaque `export` est une fabrique de l'entrée compilée. |
| `root` | Le dossier du paquet. Par défaut, le dossier de travail. |
| `official` | Indique si le paquet est officiel. Par défaut, cela suit un `packageName` qui commence par `@gwenjs/`. |
| `frameworkProviders` | Plugins du framework à installer avant le paquet. |
| `fixture` | S'exécute avant la première frame. Elle reçoit le moteur. |
| `frames` | Nombre de frames à avancer. Un entier de 1 ou plus. Par défaut 3. |
| `variant` | `"light"`, `"physics2d"` ou `"physics3d"`. |
| `bases` | Bases compilées, installées dans cet ordre, sous la forme `{ packageName, export, options? }`. |

Un problème dans la spec, ou un paquet qui ne peut pas être chargé, est un constat `INVALID_SPEC`. `runPluginConformance` ne lance pas d'exception, et `checks` reste vide.

| Ligne | Vérification | S'exécute | Ce qu'elle contrôle |
|-------|--------------|-----------|---------------------|
| `R1` | `shape` | chaque fabrique | L'export est une fonction qui renvoie un plugin avec des clés connues seulement. Signale `RUNTIME_SHAPE`. |
| `R2` | `requires` | chaque fabrique | Le plugin s'installe seul : les plugins installés sont la base de départ plus son propre nom. Signale `RUNTIME_REQUIRES`. |
| `R3` | `provides` | chaque fabrique | Chaque clé de service déclarée est fournie. Signale `RUNTIME_PROVIDES`. |
| `R4` | `frames` | chaque fabrique | Les frames sont silencieuses : aucun événement de niveau `warning`, `error` ou `fatal`, et aucune entrée de logger de niveau `warn` ou `error`. L'avertissement de budget de frame du moteur n'est pas compté : il lit l'horloge. Signale `RUNTIME_FRAME_EVENT`, `RUNTIME_DEV_WARNING` ou `RUNTIME_PER_ENTITY_PATH`. |
| `R5` | `remove` | chaque fabrique | Après `unuse`, aucune clé de service n'est injectable et aucun écouteur de hook ne reste. Signale `RUNTIME_REMOVE_LEAK`. |
| `R6` | `reentry` | chaque fabrique | `use`, `unuse`, puis `use` à nouveau réussit. Signale `RUNTIME_REENTRY`. |
| `R7` | `two-engines` | chaque fabrique | Deux moteurs reçoivent deux objets de service, et `unuse` sur l'un laisse l'autre intact. Signale `RUNTIME_TWO_ENGINES`. |
| `R8` | `stop` | chaque fabrique | Après `engine.stop()`, aucun écouteur ni plugin ne dépasse la base de départ. Signale `RUNTIME_TEARDOWN`. |
| `R9` | `options` | une fabrique avec `invalidOptions` | `engine.use` rejette ces options avec `CORE:PLUGIN_OPTIONS_INVALID`. Signale `RUNTIME_OPTIONS`. |
| `R10` | `module` | `exports` contient `./module` | L'export par défaut est un module nommé comme le paquet, et ses déclarations `addPlugin` nomment des fabriques du paquet. Signale `RUNTIME_MODULE`, ou `RUNTIME_REQUIRES` pour une valeur `requires`. |
| `RD1` | `manifest-contract` | `gwen.type` vaut `"plugin"` | `gwen.provides` et `gwen.requires` égalent ce que les fabriques fournissent et exigent. Signale `MANIFEST`. |
| `RX1-RX5` | `extension` | `spec.bases` n'est pas vide | Les règles d'extension pour chaque fabrique. Voir [Extensions](#extensions). Signale `RUNTIME_EXTENSION`. |
| `RX6` | `requirement-form` | `spec.bases` n'est pas vide | Chaque base est nommée dans `requires.plugins` sous la forme objet. Signale `RUNTIME_REQUIRES`. |
| `RB1` | `base-surface` | `exports` contient `./extension` | Le paquet expose son API d'extension comme un service. Signale `RUNTIME_EXTENSION_API`. |
| `R11` | `hooks` | chaque fabrique | Chaque hook émis au runtime est déclaré. Signale `HOOK_UNDECLARED`. |
| `R12` | `composable` | le paquet | Chaque export `use*` et `on*` lance une erreur de contexte quand il est appelé hors contexte. Signale `RUNTIME_COMPOSABLE_CONTEXT`. |

## Imports {#imports}

Un plugin n'importe que des entrées publiques du framework. Le tableau ci-dessous les recopie. Le kit lit sa liste autorisée dans `packages/plugin-conformance/src/framework-entries.generated.ts`. `pnpm generate`, dans `packages/plugin-conformance`, écrit ce fichier à partir des snapshots publics des paquets du framework : personne ne l'édite à la main.

| Paquet | Entrées qu'un fichier `src` peut importer | Entrées que seul un test peut importer |
|--------|-------------------------------------------|----------------------------------------|
| `@gwenjs/schema` | `@gwenjs/schema` | |
| `@gwenjs/kit` | `@gwenjs/kit`, `@gwenjs/kit/plugin`, `@gwenjs/kit/module` | |
| `@gwenjs/core` | `@gwenjs/core`, `@gwenjs/core/system`, `@gwenjs/core/actor`, `@gwenjs/core/scene`, `@gwenjs/core/tween`, `@gwenjs/core/zone`, `@gwenjs/core/store`, `@gwenjs/core/system/module`, `@gwenjs/core/actor/module`, `@gwenjs/core/scene/module`, `@gwenjs/core/tween/module` | `@gwenjs/core/node`, `@gwenjs/core/testing` |
| `@gwenjs/math` | `@gwenjs/math` | |
| `@gwenjs/renderer-core` | `@gwenjs/renderer-core`, `@gwenjs/renderer-core/module` | `@gwenjs/renderer-core/testing` |
| `@gwenjs/camera-core` | `@gwenjs/camera-core`, `@gwenjs/camera-core/module` | |
| `@gwenjs/physics-core` | `@gwenjs/physics-core` | |

Une entrée réservée aux tests dans `src` est `IMPORT_FORBIDDEN_ENTRY`. Ces paquets sont interdits quelle que soit l'entrée :

| Paquet | Exception |
|--------|-----------|
| `@gwenjs/app` | Un fichier de test peut importer la racine quand `devDependencies` la liste, pour lancer un vrai build. |
| `@gwenjs/vite` | Un fichier de test peut importer la racine quand `devDependencies` la liste, pour lancer un vrai build. |
| `@gwenjs/physics2d` | Aucune. |
| `@gwenjs/physics3d` | Aucune. |
| `@gwenjs/physics3d-fracture` | Aucune. |

Les autres constats de `imports` :

- Une entrée `/internal`, ou un segment `wasm`, est `IMPORT_INTERNAL`.
- Un chemin `dist/` ou `src/`, ou un sous-chemin qui n'est pas une entrée d'un paquet du framework, est `IMPORT_DEEP`.
- Tout autre paquet plugin `@gwenjs/*` est `IMPORT_FOREIGN_PLUGIN`.
- Un nom que l'entrée n'exporte pas est `IMPORT_NOT_PUBLIC`.
- Un paquet que `peerDependencies` ne déclare pas est `IMPORT_UNDECLARED`. Un fichier de test peut aussi utiliser `devDependencies`.

Une [entrée de contrat](/fr/kit/custom-module#contract-entries), `#gwen/visual`, `#gwen/hud` ou `#gwen/backdrop`, est acceptée. Aucun paquet ne la fournit : `imports` ne demande aucun paquet pour elles, et un nom absent de l'entrée est `IMPORT_NOT_PUBLIC`. Un paquet qui importe `#gwen/visual` liste un paquet `@gwenjs/*` dans ses `dependencies`, `peerDependencies` ou `devDependencies`. Le build serveur et Vitest l'incluent alors dans leur bundle, et l'entrée s'y résout aussi. `peers` compte un tel import dans `src` comme un usage du peer `@gwenjs/core`. La vérification runtime n'a pas de renderer : chaque nom d'une entrée se charge, et un appel lance une erreur.

La vérification `peers` compare chaque peer du framework avec sa plage dans `FRAMEWORK_RANGES`. Le groupe lié utilise `CORE_RANGE`. Une entrée `devDependencies` du framework doit être une version exacte.

## Extensions {#extensions}

Un plugin posé sur un autre plugin nomme la base dans `gwen.extends` et n'importe que `<base>/extension` depuis elle. La règle complète est la règle 7 de [CONTRIBUTING.md](https://github.com/gwenjs/gwen/blob/v1-alpha/CONTRIBUTING.md). [Étendre un plugin](/fr/kit/extending-a-plugin) l'explique avec un exemple.

Les vérifications qui lisent `gwen.extends` signalent `EXTENSION_ENTRY`, `EXTENSION_PEER`, `EXTENSION_OFFICIAL` et `BASE_NOT_EXTENSIBLE`. Les lignes runtime RX1 à RX6 s'exécutent quand `spec.bases` liste les bases compilées. La ligne RB1 s'exécute quand le paquet exporte `./extension`.

## Suite de dessin {#drawing}

Un renderer de [`#gwen/visual`](/fr/api/visual) lance cette suite. Elle compare les pixels d'une vraie page à une référence canvas 2D dessinée par le même navigateur. Elle vérifie les boîtes et les images (`useImage`) : la page charge ses images avec `preloadImage` avant de se dire prête. Elle vérifie les miroirs, la teinte, la répétition, l'ancre, les images lissées et un `order` donné plus tard : `reorder` et `picture-reorder` appellent `set` avec un nouvel `order` sur un visuel qui était à l'écran. La taille, le cadre, l'opacité, la teinte et la couleur sont aussi donnés à un visuel déjà à l'écran. Un visuel dont la scène dort n'est pas dessiné.

L'application de test est un dossier du dépôt du renderer, par exemple `tests/drawing/`, avec les six fichiers ci-dessous. Le dépôt liste `@gwenjs/plugin-conformance`, `@gwenjs/app` et `@playwright/test` dans `devDependencies`. En plus, `package.json` reçoit seulement le script de la suite, `"test:drawing": "playwright test -c tests/drawing"`. La CI ajoute la CLI (voir plus bas) : le lockfile ne change pas pour la CLI. La config apporte le module qui [implémente](/fr/kit/custom-module#contract-entries) `visual`.

```ts
// gwen.config.ts
import { defineConfig } from "@gwenjs/app";
import renderer from "@my-scope/renderer/module";

export default defineConfig({
  modules: [renderer()],
  mainScene: "main",
  vite: { preview: { host: "127.0.0.1", strictPort: true } },
});
```

```ts
// src/scenes/main.ts
import { defineScene } from "@gwenjs/core/scene";
import { drawingPage } from "@gwenjs/plugin-conformance/drawing-page";
import * as visual from "#gwen/visual";

export const Main = defineScene("main", drawingPage(visual));
```

```ts check
// src/scenes/cover.ts
import { defineScene } from "@gwenjs/core/scene";

export const Cover = defineScene("drawing-cover", () => {}, { overlay: "modal" });
```

```ts
// src/scenes/under.ts
import { defineScene } from "@gwenjs/core/scene";
import { drawingPage } from "@gwenjs/plugin-conformance/drawing-page";
import * as visual from "#gwen/visual";

export const Under = defineScene("drawing-under", drawingPage(visual), { keepAlive: true });
```

La page commence par `drawing-under`, qui dessine un visuel, puis pousse la scène principale par-dessus elle et s'endort. Sans cette scène, ou sans `keepAlive`, l'unique constat le dit.

```ts
// playwright.config.ts
import { defineConfig } from "@playwright/test";

export default defineConfig({
  testMatch: "*.pw.ts",
  use: { baseURL: "http://127.0.0.1:4191" },
  webServer: {
    command: "../../node_modules/.bin/gwen build && ../../node_modules/.bin/gwen preview --port 4191",
    wait: { stdout: /Preview ready at/ },
  },
});
```

```ts
// drawing.pw.ts
import { expect, test } from "@playwright/test";
import { checkDrawing, DRAWING_VIEWPORT } from "@gwenjs/plugin-conformance/drawing";

for (const density of [1, 2]) {
  test.describe(`density ${density}`, () => {
    test.use({ viewport: DRAWING_VIEWPORT, deviceScaleFactor: density });

    test("the renderer draws the boxes", async ({ page }) => {
      await page.goto("/");
      expect(await checkDrawing(page, { density })).toEqual([]);
    });
  });
}
```

- `webServer` attend la ligne que le preview affiche, pas une `url` : avec une `url`, un autre programme sur le port passerait pour le jeu pendant le build. `strictPort` arrête le preview quand le port est pris.
- `tests/drawing/` n'est qu'un exemple : le dossier est libre. Un dépôt avec des règles d'import sur `tests/` prend par exemple `fixtures/app-drawing/`. Gardez-le à deux niveaux, pour le `../../` des commandes.
- Lancez `../../node_modules/.bin/gwen` : dans ce dossier, `pnpm exec gwen` est introuvable.
- `gwen build` écrit `.gwen/`, `dist/`, `tsconfig.json` et `.gitignore` dans le dossier de test. Commitez `tsconfig.json` et `.gitignore`, formatés. Le build suivant les laisse tels quels.
- Vous devez retirer ce dossier d'une vérification des types de `tests/` lancée avant le build de `dist` : la config importe le renderer compilé.
- Dans une CI avec la stack, `@gwenjs/cli` n'est pas dans `stack-tarballs`. Le job qui lance la suite la publie avec `--publish https://github.com/gwenjs/cli` de `scripts/stack/registry.mjs run`. Il l'ajoute ensuite juste avant la suite avec `--cmd "pnpm add -D @gwenjs/cli"`, dans sa copie jetable du dépôt. Ne commitez jamais ce changement : sinon, tout dépôt qui installe ce renderer depuis la stack devrait d'abord publier la CLI. `plugin-conformance.yml` n'a pas besoin de `publish`.

Chaque constat a le code `CONFORMANCE:DRAWING` et nomme un cas : `size`, `anchor`, `anchor-outside`, `order`, `opacity`, `visible`, `round`, `rotation`, `scale`, `sleep`, `pool`, `modal-pool`, `equal-order`, `half-order`, `picture-frame`, `picture-flip-x`, `picture-flip-y`, `no-transform`, `picture-tint`, `picture-opacity`, `picture-repeat`, `picture-anchor`, `picture-rotation`, `picture-scale`, `picture-pixelated`, `picture-smooth`, `picture-order`, `reorder`, `picture-reorder`, `tint-turned`, `size-none`, `size-side`, `size-repeat`, `size-set`, `picture-svg`, `pool-no-transform`, `modal-pool-no-transform`, `woke`, `reused`, `scene-sleep`, `picture-frame-repeat`, `picture-late-size`, `picture-late-frame`, `picture-late-opacity`, `picture-late-tint`, `box-late-size`, `box-late-color`, `picture-svg-stretch`, `picture-svg-bands`. Un constat sans nom de cas dit pourquoi rien n'a été comparé. Un canal d'un pixel peut différer de 24 sur 255, et plus à moins de 1 px CSS du bord d'une forme ronde ou tournée. `picture-svg` dessine un SVG qui a un `viewBox` et aucune taille. Chaque navigateur dimensionne un tel fichier à sa façon : si ce cas échoue, chargez les images avec `pictureOf` de `@gwenjs/renderer-core`. `picture-svg-stretch` dessine un SVG qui a une taille à un autre rapport que le sien, en entier et par un `frame` : il prouve que l'image remplit sa boîte. `picture-svg-bands` fait de même avec un fichier dont le `viewBox` a un autre rapport que sa taille : il prouve que les côtés que le fichier garde autour de son `viewBox` sont aussi dessinés. Si l'un échoue, dessinez le fichier à sa taille sur un canvas, puis étirez le canvas, et n'écrivez jamais `preserveAspectRatio` dans le fichier.

`picture-smooth` a sa propre règle, car chaque renderer mélange les texels à sa façon. Un pixel qui diffère de la référence passe quand chacun de ses canaux est entre les texels qui l'entourent, à 24 près. À mi-chemin de deux texels très différents, il doit aussi rester loin des deux : des pixels durs échouent donc. La mesure, sur une sonde : entre un renderer HTML et un renderer qui mélange en lumière linéaire, 540 pixels diffèrent de plus de 24, à la densité 1, jusqu'à 104 sur 255. Entre HTML et un canvas 2D, aucun pixel : 16 au plus. Sonde du 2026-12-28, son journal `probe-1.log`, hors de ce dépôt.

## Suite HUD {#hud}

Un renderer de [`#gwen/hud`](/fr/api/visual) lance cette suite. Elle lit des captures d'une vraie page, jamais ses éléments. Faites une application de test comme celle de la suite de dessin, dans son propre dossier, sans `under.ts`. Sa config apporte le module qui implémente `hud`. Dans `src/scenes/main.ts`, le contenu de la scène principale est `hudPage(hud)` : `hud` est `import * as hud from "#gwen/hud"`, et `hudPage` vient de `@gwenjs/plugin-conformance/hud-page`. La page se couvre elle-même avec la scène modale `hud-cover` :

```ts
// src/scenes/cover.ts
import { defineScene } from "@gwenjs/core/scene";

export const Cover = defineScene("hud-cover", () => {}, { overlay: "modal" });
```

Le test attend `[]` de `checkHud(page, { density })`, de `@gwenjs/plugin-conformance/hud`, aux densités 1 et 2. La fenêtre est `DRAWING_VIEWPORT`, de la même entrée, et `deviceScaleFactor` vaut la densité. Chaque constat a le code `CONFORMANCE:DRAWING` et nomme un cas. Un constat sans nom de cas dit pourquoi la page n'a pas été lue. Un pixel est de l'encre quand un canal diffère de plus de 24 sur 255 de la page sans texte.

- `corner` : un texte est dans son coin, dans cette moitié et dans la moitié haute de l'écran.
- `same-name` : deux appelants d'un même nom ont chacun leur texte.
- `stack` : les textes d'un coin sont empilés, le premier créé en haut ; le suivant ne le déplace pas.
- `empty` : un texte `""`, ou jamais donné, ne prend pas de place.
- `set-again` : `set` remplace le texte.
- `escaped` : un texte n'est pas du balisage : `<b>x</b>` s'affiche tel qu'il est écrit.
- `spaces` : les espaces sont gardées.
- `newline` : `\n` fait une ligne.
- `no-wrap` : un texte long ne passe pas à la ligne de lui-même.
- `owners` : un texte demandé dans un acteur, un système ou une scène s'affiche.
- `leaves` : un texte part avec son propriétaire, et ne prend pas de place.
- `sleeps` : le texte d'un propriétaire endormi n'est pas là et ne prend pas de place ; le propriétaire réveillé, il revient.
- `pool` : le texte d'un propriétaire rendu à son pool n'est pas là ; repris, il est là une fois.
- `modal` : une scène modale par-dessus la page ne change rien.
- `viewports` : deux viewports, puis le second seul, ne changent rien.
- `click` : un clic sur un texte atteint ce qui est dessous. Ce cas ne lit aucun pixel : la page compare ce qui est touché à ce point avec et sans le texte.

## Suite d'horloge {#clock}

Un paquet d'images animées lance cette suite, avec le renderer de son choix. Elle vérifie sur les pixels qu'un clip suit le temps de jeu, [`engine.timeScale`](/fr/api/core). Faites une application de test comme celle de la suite de dessin, dans son propre dossier, sans `under.ts` ni `cover.ts`. Sa config apporte deux modules, celui du renderer et celui du paquet d'images : `modules: [renderer(), sprite()]`, où `renderer` implémente `visual` et `sprite` est l'export par défaut de `@gwenjs/sprite/module`. Dans `src/scenes/main.ts`, le contenu de la scène principale est `clockPage(play)` : `clockPage` vient de `@gwenjs/plugin-conformance/clock-page`, et `play` est votre fonction de sprite.

La page appelle `play(sheet, "run")` dans la fabrique d'un acteur. La planche a une `image` (une url de données PNG, une couleur unie par case), `frame`, `columns`, `pixelated`, la largeur `w` et `clips.run`, avec ses `frames` et ses `fps`. La page retire l'acteur après son cas : son image doit partir avec lui.

Le test attend `[]` de `checkClock(page, { density })`, de `@gwenjs/plugin-conformance/clock`, aux densités 1 et 2. La fenêtre est `DRAWING_VIEWPORT`, de la même entrée, et `deviceScaleFactor` vaut la densité. Un cas qui n'est pas fini après 30 s donne un constat comme `the case "speed-1" never ends`. Playwright arrête aussi un test après 30 s par défaut : donnez à ce test une limite plus longue, sur sa première ligne : `test.setTimeout(90_000);`.

Pour chaque cas, la page règle la vitesse, crée un nouvel acteur, compte le temps de jeu, puis l'arrête. Aucun cas n'attend un nombre de secondes : une CI lente obtient la même réponse pour un clip qui suit le temps de jeu. Un clip à l'horloge murale avance jusqu'à la capture : à la vitesse 0, il peut par hasard être revenu à la première case. La vérification lit la case à sa couleur, où qu'elle soit dessinée, dans les pixels qui diffèrent de la page d'avant tout cas. Une case est vue à partir d'un quart des pixels du sprite. Chaque constat a le code `CONFORMANCE:DRAWING` et nomme un cas. Un constat sans nom de cas dit pourquoi la page n'a pas été lue.

- `speed-1` : à la vitesse 1, le clip montre la case de son temps de jeu, après avoir recommencé.
- `speed-half` : à la vitesse 0.5, le clip va deux fois moins vite.
- `speed-0` : à la vitesse 0, le clip reste sur sa première case.

Un dépôt de renderer qui lance cette suite installe aussi le paquet d'images et `@gwenjs/cli`, comme la [suite de dessin](#drawing) installe la CLI. Le job ajoute `--publish https://github.com/gwenjs/sprite` : `--publish` peut être donné plusieurs fois, celui-ci s'ajoute donc à celui de la CLI. Il installe les deux avec `--cmd "pnpm add -D @gwenjs/cli @gwenjs/sprite"`, dans sa copie jetable du dépôt. Ne commitez jamais ce changement.

## Suite de décor {#backdrop}

Un renderer de `#gwen/backdrop` lance cette suite. `checkBackdrop` compare ses captures à ce que disent les données de chaque étape.

Faites une application de test comme celle de la suite de dessin, dans son propre dossier, sans `under.ts` ni `cover.ts`. Sa config apporte les modules qui implémentent `backdrop` et `visual`. Dans `src/scenes/main.ts`, le contenu de la scène principale est `backdropPage(backdrop, visual)` : `backdrop` est `import * as backdrop from "#gwen/backdrop"`, `visual` est `import * as visual from "#gwen/visual"`, et `backdropPage` vient de `@gwenjs/plugin-conformance/backdrop-page`. Les deux sont obligatoires : une étape qui utilise un `visual` absent reçoit son erreur comme constat.

Dans la page, `globalThis.__gwenBackdrop(name)` montre une étape : `map-0.75`, `map-1`, `map-1.5`, `map-2`, `gap-1.5`, `gap-3.7`, `gap-0.9`, `turn-1`, `turn-1.5`, `parallax-1`, `parallax-2`, `parallax-world-1`, `parallax-world-2`, `parallax-aligned`, `scenery-one`, `scenery-x-before`, `scenery-x-after`, `scenery-y-before`, `scenery-y-after`, `scenery-both-before`, `scenery-both-after`, `big-first`, `big-last`, `order-front`, `order-same`, `order-style`, `early-set`, `split-early`, `split-late`, `wrong-side`, `wrong-length`, `wrong-number`, `wrong-above`, `wrong-picture`, `owner-left`, `owner-asleep`, `owner-pooled`, `owner-moved` ou `owner-scene`. Une étape `scenery-*` dessine une image avec `useScenery`, une étape `order-*` ou `owner-*` les deux sortes, `early-set` une image, et chaque autre étape une carte de tuiles avec `useTiles`, toutes à pixels nets. Une étape écrit sa caméra à chaque pas du jeu. Le nombre qui finit un nom `map-*`, `gap-*`, `turn-*` ou `parallax-*` est son zoom. La caméra d'une étape `map-*` est à une place entière. Aux étapes `gap-*` et `turn-*`, elle est entre deux pixels de l'appareil. Seules les cartes des étapes `map-*` ont des trous. `turn-1` tourne la caméra de 30 degrés et `turn-1.5` de 50, dans `worldTransform.rotation.z`. La réponse est `true` quand la caméra a passé deux pas et qu'une image est dessinée, et `false` pour un autre nom. La réponse est aussi `false` quand la scène est quittée avant ces deux pas. La page n'attend pas l'image de la carte. Sur une page en développement, une étape `wrong-*` ne pose aucune carte et répond `"development"`. Une étape `order-*` pose des cartes et une image de décor, certaines avec `front`, `order`, `opacity` ou `visible` ; `order-front`, `order-style`, `split-early` et `split-late` ajoutent des apparences de `#gwen/visual`. Après `order-style`, `__gwenBackdrop(name, 1)` donne un `set` à ses arrière-plans. Après `early-set` et `split-late`, `__gwenBackdrop(name, 1)` est aussi demandé : le premier pour une seconde capture, l'autre pour donner deux viewports au jeu. L'étape suivante rend au jeu ses viewports. Après que `globalThis.__gwenBackdrop(name)` a montré une étape `owner-*`, `__gwenBackdrop(name, 1)`, puis `(name, 2)`, change le propriétaire de ce qui est à l'écran.

Le test attend `[]` de `checkBackdrop(page, { density })`, de `@gwenjs/plugin-conformance/backdrop`, à la densité 1 et 2. La fenêtre est `DRAWING_VIEWPORT`, de la même entrée, et `deviceScaleFactor` est la densité. Donnez à la page un fond noir, et à ce test une limite plus longue : `test.setTimeout(90_000);`. L'étape `early-set` demande `backdrop-late.png` : `checkBackdrop` le retient lui-même, puis sert une image à lui, donc le test ne retient rien. Pour cela, sa cible est un `BackdropTarget` : `evaluate`, `screenshot`, `route` et `unroute`. Une `Page` de Playwright en est un, sans cast. Lancez-le dans Chromium et dans WebKit.

La vérification reprend la capture d'une étape jusqu'à ce que son image apparaisse, 5 s au plus, 1 s dès qu'une étape n'a rien montré. Une étape `order-*`, `early-set`, `split-*`, `wrong-*` ou `owner-*` est reprise jusqu'à ce que chaque pixel qu'elle lit soit juste : 5 s au plus pour sa première capture, et pour celle de `early-set` une fois son image servie, et 1 s pour les autres suivantes, 1 s pour toutes dès qu'une étape n'était pas juste. Chaque constat a le code `CONFORMANCE:DRAWING`. Il nomme un cas et une étape, et donne le premier pixel faux, ou dit `no picture shows`. Quand rien n'apparaît à la première étape jouée, la vérification s'arrête là, mais la première capture de `early-set` ne doit rien montrer. Avant elle, la vérification attend que la page demande `backdrop-late.png`, aussi longtemps que pour une première capture : une page qui ne le fait pas reçoit un constat. Un constat sans cas dit pourquoi la page n'a pas été lue. Un canal d'un pixel peut différer de 24 sur 255.

Un renderer qui jette, à l'appel ou après, ou qui donne une erreur sur `engine.errors`, reçoit un constat pour l'étape, avec le message de l'erreur. La vérification continue. Un avertissement n'en donne aucun. Après une erreur `fatal`, le jeu est arrêté : l'étape suivante n'est jamais prête, et la vérification s'arrête là.

`checkBackdrop(page, { density, only })` ne joue que certaines sortes d'étapes. `only` est une liste de sortes, le premier mot d'un nom d'étape : `map`, `gap`, `turn`, `parallax`, `scenery`, `big`, `order`, `early`, `split`, `wrong` ou `owner`. Les étapes sont jouées dans leur ordre, chacune une fois. Une liste vide, ou un nom qui n'est pas une sorte, donne un constat, et rien n'est demandé à la page. `only` sert à réparer un renderer. Le test d'un renderer ne donne pas d'`only`, pour jouer toutes les étapes.

- `map` : chaque pixel hors d'une ligne a la couleur de son quart de tuile, et un trou ne montre aucune tuile. Les bords des quarts sont aussi des lignes, et hors de la carte est comme un trou.
- `gap` : dans la carte, chaque pixel porte la tuile de sa place. À un pixel de l'appareil du bord d'un quart, il porte une des couleurs qui s'y touchent, ou un mélange. Le fond est un constat. Une tuile qui ne touche pas cette place en est un aussi, et un bout de tuile qui n'est pas à cette place. Le bord extérieur de la carte n'est pas lu.
- `turn` : la carte tourne avec la caméra autour du centre de la vue : pour `rotation.z`, comme le fait un canvas avec `rotate(-rotation.z)`. Quelques tuiles loin du centre sont d'abord lues à leur place tournée, puis les joints comme pour `gap`. Dessinez droite une carte tournée, puis tournez-la d'une pièce.
- `parallax` : une carte avec une `parallax` de [0.5, 0] (`parallax-1`, `parallax-2`), de [1, 0.5] (`parallax-world-*`) ou de [0.5, 0.5] (`parallax-aligned`, au zoom 1, dont le `at` la met au centre de la vue). Elle est dessinée comme par une caméra placée en `camera * parallax`, à tout zoom. Lue comme `gap`.
- `scenery` : une image de 64 sur 32 pixels au zoom 1.3, seule (`scenery-one`) ou répétée sur `x`, `y` ou `both`, la caméra à -10000 (`before`) ou à 10000 (`after`) sur chaque axe répété. Dans l'image, lue comme `gap`. Son bord n'est pas lu. Hors de l'image, sur un axe sans répétition, aucun pixel ne porte une couleur de l'image.
- `big` : une carte de 200 sur 50 tuiles, le centre de la vue sur son coin haut gauche (`big-first`), puis sur son coin bas droit (`big-last`). Lue comme `gap`.
- `order` : un arrière-plan du fond est sous toutes les apparences et un de devant les recouvre, quel que soit leur `order` (`order-front`). D'un même côté, l'`order` le plus haut est devant, puis le dernier créé (`order-same`). `opacity` et `visible` s'affichent, et `set` les change, ainsi que `order` (`order-style`).
- `early` : plusieurs `set` de `at` sur une image qui n'est pas chargée (`early-set`). Rien n'est dessiné, puis l'image apparaît au dernier `at`.
- `split` : deux viewports côte à côte, faits avant qu'une carte soit dessinée (`split-early`) ou quand elle est à l'écran (`split-late`). La carte se voit là où se voit une boîte de `useBox` : dans chaque vue, avec sa caméra, coupée à son bord.
- `wrong` : des cartes fausses à côté d'une juste, dessinées comme le dit la colonne production d'[Une carte fausse](/fr/api/backdrop#une-carte-fausse), sans erreur : un côté faux (`wrong-side`), une longueur fausse (`wrong-length`), un numéro négatif ou non entier (`wrong-number`) ou au-dessus de l'image (`wrong-above`), et une image avec un morceau de tuile (`wrong-picture`). Sur une page en développement, un seul constat le dit pour les cinq : lancez la suite sur un jeu compilé (`gwen build`, puis `gwen preview`). La suite ne vérifie pas une carte fausse en développement, où elle jette à l'appel, ou est dite une fois sur `engine.errors` pour chaque carte. L'auteur d'un renderer écrit ce test : [`getTileGridFault`](/fr/api/renderer-core#regles-d-un-decor) de `@gwenjs/renderer-core` fait le travail.
- `owner` : une carte et une image de décor d'un même propriétaire. Elles partent avec leur acteur (`owner-left`) et avec leur scène (`owner-scene`, où `replace` entre de nouveau dans la scène courante). Elles sont cachées pendant que leur propriétaire dort et reviennent à son réveil (`owner-asleep`), cachées pendant qu'il attend dans son pool et reviennent quand il est réutilisé (`owner-pooled`), et ne bougent pas avec leur acteur (`owner-moved`). Dans `owner-left`, `owner-asleep` et `owner-pooled`, une carte de la page reste. Un décor caché laisse le fond, tel qu'il est lu dans le coin en haut à gauche de l'écran.

## Erreurs {#errors}

Chaque constat a un code avec le préfixe `CONFORMANCE`. Chaque code a une cause et un correctif dans la [référence des erreurs](/fr/api/errors). Ce tableau relie chaque vérification à ses codes.

| Vérification | Codes |
|--------------|-------|
| `exports` | [`CONFORMANCE:EXPORTS_INVALID`](/fr/api/errors#conformance-exports-invalid) |
| `snapshot-values`, `snapshot-types` | [`CONFORMANCE:SNAPSHOT_MISMATCH`](/fr/api/errors#conformance-snapshot-mismatch), [`CONFORMANCE:PRIVATE_EXPORT`](/fr/api/errors#conformance-private-export) |
| `publint` | [`CONFORMANCE:PUBLINT`](/fr/api/errors#conformance-publint) |
| `attw` | [`CONFORMANCE:ATTW`](/fr/api/errors#conformance-attw) |
| `readme` | [`CONFORMANCE:README_EXPORT_MISSING`](/fr/api/errors#conformance-readme-export-missing) |
| `imports` | [`CONFORMANCE:IMPORT_DEEP`](/fr/api/errors#conformance-import-deep), [`CONFORMANCE:IMPORT_FORBIDDEN_ENTRY`](/fr/api/errors#conformance-import-forbidden-entry), [`CONFORMANCE:IMPORT_FOREIGN_PLUGIN`](/fr/api/errors#conformance-import-foreign-plugin), [`CONFORMANCE:IMPORT_INTERNAL`](/fr/api/errors#conformance-import-internal), [`CONFORMANCE:IMPORT_NOT_PUBLIC`](/fr/api/errors#conformance-import-not-public), [`CONFORMANCE:IMPORT_UNDECLARED`](/fr/api/errors#conformance-import-undeclared), [`CONFORMANCE:EXTENSION_ENTRY`](/fr/api/errors#conformance-extension-entry) |
| `augment` | [`CONFORMANCE:AUGMENT_TARGET`](/fr/api/errors#conformance-augment-target) |
| `hooks`, `R11` | [`CONFORMANCE:HOOK_DYNAMIC_NAME`](/fr/api/errors#conformance-hook-dynamic-name), [`CONFORMANCE:HOOK_FOREIGN_NAMESPACE`](/fr/api/errors#conformance-hook-foreign-namespace), [`CONFORMANCE:HOOK_NAMESPACE_INVALID`](/fr/api/errors#conformance-hook-namespace-invalid), [`CONFORMANCE:HOOK_RESERVED`](/fr/api/errors#conformance-hook-reserved), [`CONFORMANCE:HOOK_UNDECLARED`](/fr/api/errors#conformance-hook-undeclared) |
| `error-prefix` | [`CONFORMANCE:ERROR_PREFIX_FOREIGN`](/fr/api/errors#conformance-error-prefix-foreign), [`CONFORMANCE:ERROR_PREFIX_INVALID`](/fr/api/errors#conformance-error-prefix-invalid) |
| `test-mocks` | [`CONFORMANCE:TEST_MOCKS_FRAMEWORK`](/fr/api/errors#conformance-test-mocks-framework) |
| `peers` | [`CONFORMANCE:PEER_RANGE`](/fr/api/errors#conformance-peer-range), [`CONFORMANCE:PEER_UNUSED`](/fr/api/errors#conformance-peer-unused), [`CONFORMANCE:DEV_PIN`](/fr/api/errors#conformance-dev-pin), [`CONFORMANCE:EXTENSION_PEER`](/fr/api/errors#conformance-extension-peer) |
| `side-effects` | [`CONFORMANCE:SIDE_EFFECTS`](/fr/api/errors#conformance-side-effects) |
| `module-types` | [`CONFORMANCE:MODULE_TYPES`](/fr/api/errors#conformance-module-types) |
| `kit-entries` | [`CONFORMANCE:KIT_ENTRY`](/fr/api/errors#conformance-kit-entry), [`CONFORMANCE:IMPORT_UNDECLARED`](/fr/api/errors#conformance-import-undeclared) |
| `kit-names` | [`CONFORMANCE:KIT_NAME`](/fr/api/errors#conformance-kit-name) |
| `compiled` | [`CONFORMANCE:NOT_COMPILED`](/fr/api/errors#conformance-not-compiled) |
| `free-names` | [`CONFORMANCE:FREE_NAME`](/fr/api/errors#conformance-free-name) |
| `manifest`, `RD1` | [`CONFORMANCE:MANIFEST`](/fr/api/errors#conformance-manifest), [`CONFORMANCE:EXTENSION_OFFICIAL`](/fr/api/errors#conformance-extension-official), [`CONFORMANCE:BASE_NOT_EXTENSIBLE`](/fr/api/errors#conformance-base-not-extensible) |
| `lockfile` | [`CONFORMANCE:LOCKFILE_DRIFT`](/fr/api/errors#conformance-lockfile-drift) |
| `checkDrawing`, `checkHud`, `checkClock`, `checkBackdrop` | [`CONFORMANCE:DRAWING`](/fr/api/errors#conformance-drawing) |
| `lockfile` (pas de lockfile, un `lockfileVersion` autre que 9.0, une ref qui ne se résout pas), un `profile` invalide venant d'un appelant JS, une spec runtime invalide | [`CONFORMANCE:INVALID_SPEC`](/fr/api/errors#conformance-invalid-spec) |
| `R1` | [`CONFORMANCE:RUNTIME_SHAPE`](/fr/api/errors#conformance-runtime-shape) |
| `R2`, `R10`, `RX6` | [`CONFORMANCE:RUNTIME_REQUIRES`](/fr/api/errors#conformance-runtime-requires) |
| `R3` | [`CONFORMANCE:RUNTIME_PROVIDES`](/fr/api/errors#conformance-runtime-provides) |
| `R4` | [`CONFORMANCE:RUNTIME_FRAME_EVENT`](/fr/api/errors#conformance-runtime-frame-event), [`CONFORMANCE:RUNTIME_DEV_WARNING`](/fr/api/errors#conformance-runtime-dev-warning), [`CONFORMANCE:RUNTIME_PER_ENTITY_PATH`](/fr/api/errors#conformance-runtime-per-entity-path) |
| `R5` | [`CONFORMANCE:RUNTIME_REMOVE_LEAK`](/fr/api/errors#conformance-runtime-remove-leak) |
| `R6` | [`CONFORMANCE:RUNTIME_REENTRY`](/fr/api/errors#conformance-runtime-reentry) |
| `R7` | [`CONFORMANCE:RUNTIME_TWO_ENGINES`](/fr/api/errors#conformance-runtime-two-engines) |
| `R8` | [`CONFORMANCE:RUNTIME_TEARDOWN`](/fr/api/errors#conformance-runtime-teardown) |
| `R9` | [`CONFORMANCE:RUNTIME_OPTIONS`](/fr/api/errors#conformance-runtime-options) |
| `R10` | [`CONFORMANCE:RUNTIME_MODULE`](/fr/api/errors#conformance-runtime-module) |
| `RX1-RX5` | [`CONFORMANCE:RUNTIME_EXTENSION`](/fr/api/errors#conformance-runtime-extension) |
| `RB1` | [`CONFORMANCE:RUNTIME_EXTENSION_API`](/fr/api/errors#conformance-runtime-extension-api) |
| `R12` | [`CONFORMANCE:RUNTIME_COMPOSABLE_CONTEXT`](/fr/api/errors#conformance-runtime-composable-context) |

## Dépannage {#troubleshooting}

### Aucun tarball de stack disponible

Le job s'arrête avec `no green push run of ci.yml on <ref> in gwenjs/gwen`, ou avec `run <id> has no live stack-tarballs: it is kept 7 days, rerun ci.yml on <ref>`. La stack vient du dernier run push vert de `ci.yml` parmi les 60 derniers commits de `gwen-ref`, et l'artefact de ce run est conservé sept jours. Relancez `ci.yml` sur cette ref de gwenjs/gwen.

Le job peut aussi s'arrêter avec `old answer of GitHub: no push run of ci.yml for <sha>`. GitHub montre une vérification pour ce commit mais aucun run, après trois essais. Le job ne saute jamais un tel commit. Relancez le job.

### Le lockfile dérive

Après l'ajout de la devDependency, le job peut signaler `CONFORMANCE:LOCKFILE_DRIFT`. Une installation de la stack ne doit déplacer que des paquets `@gwenjs`. Commitez le `pnpm-lock.yaml` mis à jour, et relisez le changement tiers.

### Un nom n'est pas dans le README

La vérification `readme` veut chaque nom de `public-api.snap.json` dans `README.md` comme identifiant entier. Après `gwen-conformance check --write`, ajoutez les nouveaux noms au README.

### Un import d'app ou de vite dans src

`@gwenjs/app` et `@gwenjs/vite` sont interdits dans `src`. Seul un fichier de test peut importer leur racine, pour lancer un vrai build, et seulement quand `devDependencies` liste le paquet.
