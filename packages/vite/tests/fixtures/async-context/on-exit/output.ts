import { asyncContext as __asyncContext } from "@gwenjs/core/bootstrap";
import { onExit } from "@gwenjs/core/scene";

onExit(async () => { const [__wait, __resume, __leave] = __asyncContext(); try {
  __resume(await __wait(()=>save(/*@map*/ mark)));
 } finally { __leave(); }});
