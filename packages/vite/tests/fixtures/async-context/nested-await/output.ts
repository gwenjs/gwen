import { asyncContext as __asyncContext } from "@gwenjs/core/bootstrap";
import { onEnter } from "@gwenjs/core/scene";

onEnter(async () => { const [__wait, __resume, __leave] = __asyncContext(); try {
  __resume(await __wait(((it) => () => it)(load(__resume(await __wait(()=>read()))))));
 } finally { __leave(); }});
