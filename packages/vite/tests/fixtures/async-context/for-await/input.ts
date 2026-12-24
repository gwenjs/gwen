import { onEnter } from "@gwenjs/core/scene"

onEnter(async () => {
  outer: for await (const level of await load(/*@map*/ mark)) {
    if (skip(level)) continue outer
    use(level)
  }
  for await (const part of parts) await draw(part)
  done()
})
