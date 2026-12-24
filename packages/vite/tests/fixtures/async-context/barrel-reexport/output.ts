import { asyncContext as __asyncContext } from "@gwenjs/core/bootstrap";
import { onEnter } from "./barrel";

onEnter(async () => { const [__wait, __resume, __leave] = __asyncContext(); try {
  __resume(await __wait(()=>load(/*@map*/ mark)));
 } finally { __leave(); }});
