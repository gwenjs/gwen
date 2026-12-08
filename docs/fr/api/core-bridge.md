---
title: "@gwenjs/core/bridge"
description: "Vue typée de la glue WASM active."
---

# @gwenjs/core/bridge

`defineWasmSurface` nomme les exports de glue qu'un appelant peut utiliser. `useWasmSurface` lie cette surface au moteur courant et renvoie un `WasmSurfaceHandle`.

`exports` est l'objet glue actif, typé avec les noms déclarés. `requireExports()` lève `CORE:WASM_EXPORT_MISSING` quand un nom déclaré est absent. `mapError` transforme un échec brut en `GwenWasmError`, et un trap en `GwenWasmPanicError`. `call` est l'enveloppe qui alloue. Le chemin chaud est un appel direct à `exports` dans un try/catch construit une seule fois.
