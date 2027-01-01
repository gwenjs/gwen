# ADR 0014 — Contract entries

## Status

Accepted. Records the rules of the contract entries (#2051). It holds rules only: no type and no code.

## Entries

A contract entry is an id `#gwen/<entry>` that a package imports without naming who provides it. Its interface is a member of `GwenContractEntries`, in schema.

| Entry | What it is |
|---|---|
| `#gwen/visual` | Looks that follow an actor: boxes and pictures |
| `#gwen/hud` | Text fixed on the screen |
| `#gwen/backdrop` | Maps of tiles and scenery behind or in front of the looks, with parallax |

A package adds its own entry by declaration merging.

## All or nothing

The module that implements an entry exports every member of its interface. A missing function breaks the build with `MISSING_EXPORT`, also in a game that does not call it.
A new kind of drawing is a new entry. It is not a new optional member of an old one.

## Layers

The module that implements an entry owns its layers.

## Providers

Two modules that implement one entry is a normal case. The `contracts` key of `gwen.config.ts` chooses one.
The choice is asked by use. Without one, the config is accepted and an import of the entry is refused with the error of the config. A type-only import is no use of the entry, and a test that mocks it needs no choice.
`implements` is data. The app reads it without running a `setup`.
The entries of core always win: a module never links one.

## Types

The types of an entry come from the contract, not from the module that implements it. A change of module never changes the types of a game.

## Names

A kit and a plugin name no renderer. They import `#gwen/<entry>`.
