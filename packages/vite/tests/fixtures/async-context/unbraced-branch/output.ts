import { asyncContext as __asyncContext } from "@gwenjs/core/bootstrap";
import { onEnter } from "@gwenjs/core/scene";

onEnter(async () => { const [__wait, __resume, __leave] = __asyncContext(); try {
  if (a) __resume(await __wait(()=>f()));
  else __resume(await __wait(()=>g(/*@map*/ mark)));
 } finally { __leave(); }});
