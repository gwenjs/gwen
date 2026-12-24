import { asyncContext as __asyncContext } from "@gwenjs/core/bootstrap";
import { onEnter } from "@gwenjs/core/scene";

onEnter(async () => { const [__wait, __resume, __leave] = __asyncContext(); try {
  const label = `asset ${__resume(await __wait(()=>load(/*@map*/ mark)))}`;
  void label;
 } finally { __leave(); }});
