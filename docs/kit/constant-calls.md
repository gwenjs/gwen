# Constant calls

A kit can check the data a game writes in a call while the game builds. A block of height 0 then stops `vite build` and shows on the page of `gwen dev`, with the file, line and column of the `0`.

## Declare a rule

The field `constantCalls` of the module lists the calls to check.

```ts
export default defineGwenModule({
  meta: { name: "@acme/blocks" },
  constantCalls: [
    { name: "blocks:size", call: "block", from: "@acme/blocks", argument: 0, check: checkBlock },
  ],
  setup() {},
});
```

`call` is the name the package exports, `from` the import source, `argument` the position of the data, from 0. The build finds the call by its import: a renamed import, a namespace, an auto-import, `#gwen`, and a barrel of the game (`export { block } from`, `export * from`).

## Refuse a value

`check` receives the value and a report. `check` is synchronous: a promise stops the build. `report.raise(path, error)` stops at the value of `path`, such as `["blocks", 1, "h"]`, or `[]` for the whole argument. A missing field shows at its nearest parent.

```ts
export function checkBlock(value: unknown, report: GwenConstantReport): void {
  if (isFlat(value)) report.raise(["h"], new BlocksError("A block needs a height above 0."));
}
```

`raise` stops at its first call. A kit with several faults puts them all in one error and gives the path of the first one: the build and the page then show the same list.

An error `check` throws without `raise` shows at the argument when it is a GWEN error. Any other one is `VITE:TRANSFORM_UNIT_FAILED`.

## In dev

Call the same `check` in the function of the kit: the running game then says the same message. `gwen dev` runs it too. Save the file right and the error leaves the page.

## What is read

| In the call | Read |
|---|---|
| Written in the call: number, text, boolean, `null`, list, object, `-`, `+`, `!`, arithmetic of two numbers | Yes |
| A `const` of the file that holds a number, a text or a boolean | Yes |
| A `const` that holds an object or a list | No |
| A JSON file, an import | No |
| A call, a member, a spread, no argument | No |

One part that is not read leaves the whole argument unread, and nothing stops. With `engine.debug`, or `gwen({ debug: true })`, one line says so: file, line, rule, reason.

## Data in its own file

Give the kit a function around the data, and a rule for that function too:

```ts
export default defineLevel({ blocks: [{ w: 4, h: 1 }] });
```

The check also runs with `optimizer: false` and `// @gwen-no-optimize`: it optimises nothing. Files of `node_modules` are not read.
