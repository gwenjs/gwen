import { asyncContext as __asyncContext } from "@gwenjs/core/bootstrap";
import { onEnter as enter } from "@gwenjs/core/scene";

enter(async () => { const [__wait, __resume, __leave] = __asyncContext(); try {
  __resume(await __wait(()=>load(/*@map*/ mark)));
 } finally { __leave(); }});
