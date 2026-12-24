import { asyncContext as __asyncContext } from "@gwenjs/core/bootstrap";
import { onPreload } from "@gwenjs/core/scene";

onPreload(async (event) => { const [__wait, __resume, __leave] = __asyncContext(); try {
  __resume(await __wait(()=>load(/*@map*/ mark)));
  event.progress("a", 1, 1);
 } finally { __leave(); }});
