import { asyncContext as __asyncContext } from "@gwenjs/core/bootstrap";
import { onPreload as preload } from "@gwenjs/core/scene";

preload(async () => { const [__wait, __resume, __leave] = __asyncContext(); try {
  __resume(await __wait(()=>load(/*@map*/ mark)));
 } finally { __leave(); }});
