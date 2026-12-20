---
title: "@gwenjs/physics3d-fracture"
description: "Référence API pour @gwenjs/physics3d-fracture."
---

<!-- docs-check: guarded -->

# @gwenjs/physics3d-fracture

`pnpm add @gwenjs/physics3d-fracture`

Module de fracture Voronoi pour maillages triangulaires 3D, compilé en WebAssembly. À partir d'un maillage et d'un point d'impact, il partitionne la géométrie en un nombre configurable de fragments. Le module est chargé à l'exécution via `engine.loadWasmModule()` et ne dépend pas de `@gwenjs/core`.

## Installation

```bash
pnpm add @gwenjs/physics3d-fracture
```

Le binaire WASM est embarqué avec le package. Aucune configuration de plugin Vite supplémentaire n'est requise.

## Initialisation

### initFracture(module_or_path?)

**Signature:**
```ts check
import { initFracture as engineInitFracture } from '@gwenjs/physics3d-fracture'
import type { InitInput, InitOutput } from '@gwenjs/physics3d-fracture'

type InitFracture = (
  module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>
) => Promise<InitOutput>

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false
export const initFracture: Equal<InitFracture, typeof engineInitFracture> = true
```

**Description.** Initialise le module WASM de façon asynchrone. À appeler une seule fois avant d'utiliser `voronoi_fracture`. Accepte un chemin optionnel vers le fichier `.wasm` ou une `Response`/`ArrayBuffer` déjà récupérée. Si omis, le chemin par défaut résolu par le bundler est utilisé.

**Paramètres:**
| Paramètre | Type | Description |
|---|---|---|
| module_or_path | `{ module_or_path: InitInput \| Promise<InitInput> } \| InitInput \| Promise<InitInput>` | Source WASM optionnelle. Passer `InitInput` directement est déprécié |

**Retourne:** `Promise<InitOutput>` — instance du module résolue une fois le WASM prêt.

**Exemple:**
```ts check
import { initFracture } from '@gwenjs/physics3d-fracture'

await initFracture()
// module prêt — voronoi_fracture peut maintenant être appelée
```

### initSync(input)

**Signature:**
```ts check
import { initSync as engineInitSync } from '@gwenjs/physics3d-fracture'
import type { InitOutput, SyncInitInput } from '@gwenjs/physics3d-fracture'

type InitSync = (module: { module: SyncInitInput } | SyncInitInput) => InitOutput

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false
export const initSync: Equal<InitSync, typeof engineInitSync> = true
```

**Description.** Initialise le module WASM de façon synchrone. Nécessite que les octets `.wasm` soient déjà disponibles en mémoire (par exemple récupérés ou intégrés). Utile dans les environnements où `await` au niveau supérieur n'est pas disponible.

**Paramètres:**
| Paramètre | Type | Description |
|---|---|---|
| module | `{ module: SyncInitInput } \| SyncInitInput` | Octets WASM pré-chargés |

**Retourne:** `InitOutput` — instance du module.

**Exemple:**
```ts check
import { initSync } from '@gwenjs/physics3d-fracture'

export async function loadFracture(): Promise<void> {
  // Les octets .wasm, récupérés là où votre application sert le fichier
  const response = await fetch('/gwen_physics3d_fracture_bg.wasm')
  const bytes = await response.arrayBuffer()

  initSync({ module: bytes })
  // module prêt
}
```

## Fonctions

### voronoi_fracture(vertices_flat, indices_flat, impact_x, impact_y, impact_z, shard_count, seed)

**Signature:**
```ts check
import { voronoi_fracture as engineVoronoiFracture } from '@gwenjs/physics3d-fracture'

type VoronoiFracture = (
  vertices_flat: Float32Array,
  indices_flat: Uint32Array,
  impact_x: number,
  impact_y: number,
  impact_z: number,
  shard_count: number,
  seed: number
) => Float32Array

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false
export const voronoi_fracture: Equal<VoronoiFracture, typeof engineVoronoiFracture> = true
```

**Description.** Fracture un maillage triangulaire en jusqu'à `shard_count` fragments à l'aide de l'affectation de sites Voronoi. Les sites sont distribués autour du point d'impact en utilisant la graine LCG fournie pour la reproductibilité. Seuls les fragments non vides sont inclus dans le buffer de sortie.

**Paramètres:**
| Paramètre | Type | Description |
|---|---|---|
| vertices_flat | `Float32Array` | Positions de sommets entrelacées : `[x0, y0, z0, x1, y1, z1, ...]` |
| indices_flat | `Uint32Array` | Indices de triangles : `[a0, b0, c0, a1, b1, c1, ...]` |
| impact_x | `number` | Coordonnée X du point d'impact dans l'espace local du maillage |
| impact_y | `number` | Coordonnée Y du point d'impact dans l'espace local du maillage |
| impact_z | `number` | Coordonnée Z du point d'impact dans l'espace local du maillage |
| shard_count | `number` | Nombre de fragments souhaités (plage recommandée : 1–64) |
| seed | `number` | Graine aléatoire LCG pour des motifs de fracture reproductibles |

**Retourne:** `Float32Array` — buffer `f32` plat encodant tous les fragments non vides. L'appelant est responsable de l'interprétation de la disposition des fragments dans le buffer (voir [Notes](#notes)).

**Exemple:**
```ts check
import { initFracture, voronoi_fracture } from '@gwenjs/physics3d-fracture'

await initFracture()

// Construction d'un cube unité simple (disposition SoA plate attendue par le module WASM)
const vertices = new Float32Array([
  -0.5, -0.5, -0.5,
   0.5, -0.5, -0.5,
   0.5,  0.5, -0.5,
  -0.5,  0.5, -0.5,
  -0.5, -0.5,  0.5,
   0.5, -0.5,  0.5,
   0.5,  0.5,  0.5,
  -0.5,  0.5,  0.5,
])

const indices = new Uint32Array([
  0, 1, 2,  0, 2, 3, // face -Z
  4, 6, 5,  4, 7, 6, // face +Z
  0, 4, 5,  0, 5, 1, // face -Y
  2, 6, 7,  2, 7, 3, // face +Y
  0, 3, 7,  0, 7, 4, // face -X
  1, 5, 6,  1, 6, 2, // face +X
])

// Fracture au centre avec 8 fragments, graine 42
const shardBuffer = voronoi_fracture(
  vertices,
  indices,
  0.0, 0.0, 0.0, // point d'impact
  8,             // nombre de fragments
  42             // graine
)

console.log('Longueur du buffer de sortie :', shardBuffer.length)
```

**Intégration avec le moteur :**
```ts check
import { defineComponent, Types } from '@gwenjs/core'
import { defineSystem, onUpdate, useQuery } from '@gwenjs/core/system'
import { voronoi_fracture, initFracture } from '@gwenjs/physics3d-fracture'

// Initialiser le module WASM une seule fois au démarrage
await initFracture()

const Breakable = defineComponent({
  name: 'DocsFractureBreakable',
  schema: {
    triggered: Types.bool,
    impactX: Types.f32,
    impactY: Types.f32,
    impactZ: Types.f32,
  },
})

// Un seul triangle tient lieu de maillage de l'entité cassée
const vertices = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0])
const indices = new Uint32Array([0, 1, 2])

export const FractureSystem = defineSystem(function FractureSystem() {
  const targets = useQuery([Breakable])

  onUpdate(() => {
    for (const chunk of targets) {
      const breakable = chunk.get(Breakable)
      for (let row = 0; row < chunk.count; row += 1) {
        if (!breakable.triggered[row]) continue

        const shards = voronoi_fracture(
          vertices,
          indices,
          breakable.impactX[row] ?? 0,
          breakable.impactY[row] ?? 0,
          breakable.impactZ[row] ?? 0,
          16,  // nombre de fragments
          Math.floor(Math.random() * 0xffffffff)
        )

        // traitement des fragments...
        void shards
        breakable.triggered[row] = 0
      }
    }
  })
})
```

## Types

### InitInput

```ts check
import type { InitInput as EngineInitInput } from '@gwenjs/physics3d-fracture'

type InitInput =
  | RequestInfo
  | URL
  | Response
  | BufferSource
  | WebAssembly.Module

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false
export const initInput: Equal<InitInput, EngineInitInput> = true
```

Formes acceptées pour la source WASM passée à `initFracture`. Le plus souvent une URL sous forme de chaîne ou une `Response` de `fetch`.

### SyncInitInput

```ts check
import type { SyncInitInput as EngineSyncInitInput } from '@gwenjs/physics3d-fracture'

type SyncInitInput = BufferSource | WebAssembly.Module

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false
export const syncInitInput: Equal<SyncInitInput, EngineSyncInitInput> = true
```

Formes acceptées pour l'initialiseur synchrone `initSync`. Doit déjà être en mémoire — aucune requête réseau n'est effectuée.

### InitOutput

```ts check
import type { InitOutput as EngineInitOutput } from '@gwenjs/physics3d-fracture'

interface InitOutput {
  readonly memory: WebAssembly.Memory
  readonly voronoi_fracture: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number) => void
  readonly __wbindgen_add_to_stack_pointer: (a: number) => number
  readonly __wbindgen_export: (a: number, b: number) => number
  readonly __wbindgen_export2: (a: number, b: number, c: number) => void
}

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false
export const initOutput: Equal<InitOutput, EngineInitOutput> = true
```

Exports WASM bruts retournés par `initFracture` ou `initSync`. En utilisation normale, préférer le wrapper typé `voronoi_fracture` exporté directement depuis le package plutôt que d'appeler la version brute basée sur les pointeurs depuis `InitOutput`.

## Notes

- **Plage de shard_count.** Les valeurs entre 1 et 64 sont recommandées. Des valeurs plus élevées augmentent le temps de calcul et peuvent produire des fragments dégénérés (vides) automatiquement exclus de la sortie.
- **Disposition du buffer de sortie.** Le `Float32Array` retourné encode tous les fragments non vides séquentiellement. Chaque fragment est représenté comme une liste plate de positions de sommets (triplets x, y, z) formant sa géométrie triangulée. Aucun buffer d'indices n'est retourné — chaque trois valeurs forment un sommet, chaque neuf valeurs forment un triangle. Un en-tête de délimitation de fragment peut être ajouté avant chaque fragment selon la version ; consulter le changelog du package pour la disposition exacte de la version installée.
- **Reproductibilité.** Passer le même entier `seed` avec le même maillage et le même point d'impact garantit un buffer de sortie identique entre les appels et les plateformes.
- **Espace local du maillage.** Les coordonnées d'impact sont attendues dans l'espace local du maillage, pas en espace monde. Appliquer l'inverse de la transformation du maillage avant de passer des coordonnées en espace monde.
- **Sécurité des threads.** Le module WASM n'est pas thread-safe. Ne pas appeler `voronoi_fracture` en concurrence depuis plusieurs workers partageant la même instance `InitOutput`.
