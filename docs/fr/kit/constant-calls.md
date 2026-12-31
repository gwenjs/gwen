# Appels à données constantes

Un kit peut vérifier les données qu’un jeu écrit dans un appel pendant la construction du jeu. Un bloc de hauteur 0 arrête alors `vite build` et s’affiche sur la page de `gwen dev`, avec le fichier, la ligne et la colonne du `0`.

## Déclarer une règle

Le champ `constantCalls` du module liste les appels à vérifier.

```ts
export default defineGwenModule({
  meta: { name: "@acme/blocks" },
  constantCalls: [
    { name: "blocks:size", call: "block", from: "@acme/blocks", argument: 0, check: checkBlock },
  ],
  setup() {},
});
```

`call` est le nom exporté par le paquet, `from` la source de l’import, `argument` la position des données, à partir de 0. La construction trouve l’appel par son import : import renommé, espace de noms, auto-import, `#gwen`, et fichier d’index du jeu (`export { block } from`, `export * from`).

## Refuser une valeur

`check` reçoit la valeur et un rapport. `check` est synchrone : une promesse arrête la construction. `report.raise(path, error)` arrête à la valeur de `path`, par exemple `["blocks", 1, "h"]`, ou `[]` pour l’argument entier. Un champ absent est montré à son parent le plus proche.

```ts
export function checkBlock(value: unknown, report: GwenConstantReport): void {
  if (isFlat(value)) report.raise(["h"], new BlocksError("A block needs a height above 0."));
}
```

`raise` s’arrête à son premier appel. Un kit qui trouve plusieurs fautes les met toutes dans une seule erreur et donne le chemin de la première : la construction et la page montrent alors la même liste.

Une erreur que `check` lève sans `raise` est montrée à l’argument quand c’est une erreur GWEN. Toute autre devient `VITE:TRANSFORM_UNIT_FAILED`.

## En développement

Appelez le même `check` dans la fonction du kit : le jeu en marche dit alors le même message. `gwen dev` l’exécute aussi. Enregistrez le fichier corrigé et l’erreur quitte la page.

## Ce qui est lu

| Dans l’appel | Lu |
|---|---|
| Écrit dans l’appel : nombre, texte, booléen, `null`, liste, objet, `-`, `+`, `!`, calcul sur deux nombres | Oui |
| Une `const` du fichier qui contient un nombre, un texte ou un booléen | Oui |
| Une `const` qui contient un objet ou une liste | Non |
| Un fichier JSON, un import | Non |
| Un appel, un membre, un spread, pas d’argument | Non |

Une seule partie non lue laisse tout l’argument non lu, et rien ne s’arrête. Avec `engine.debug`, ou `gwen({ debug: true })`, une ligne le dit : fichier, ligne, règle, raison.

## Des données dans leur propre fichier

Donnez au kit une fonction autour des données, et une règle pour cette fonction aussi :

```ts
export default defineLevel({ blocks: [{ w: 4, h: 1 }] });
```

La vérification tourne aussi avec `optimizer: false` et `// @gwen-no-optimize` : elle n’optimise rien. Les fichiers de `node_modules` ne sont pas lus.
