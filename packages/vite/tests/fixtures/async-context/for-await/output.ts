import { asyncContext as __asyncContext } from "@gwenjs/core/bootstrap";
import { asyncEach as __each } from "@gwenjs/core/bootstrap";
import { onEnter } from "@gwenjs/core/scene"

onEnter(async () => { const [__wait, __resume, __leave] = __asyncContext(); try {
  try { outer: for await (const level of __each(__resume(await __wait(()=>load(/*@map*/ mark))), __leave)) { __resume();
    if (skip(level)) continue outer
    use(level)
  } } finally { __resume(); }
  try { for await (const part of __each(parts, __leave)) { __resume(); __resume(await __wait(()=>draw(part))) } } finally { __resume(); }
  done()
 } finally { __leave(); }})
