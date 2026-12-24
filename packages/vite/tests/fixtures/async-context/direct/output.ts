import { asyncContext as __asyncContext } from "@gwenjs/core/bootstrap";
import { onEnter } from "@gwenjs/core/scene";

onEnter(async () => { const [__wait, __resume, __leave] = __asyncContext(); try {
  const value = __resume(await __wait(()=>load(/*@map*/ mark)));
  __resume(await __wait(()=>next()));
  report(value);
 } finally { __leave(); }});
