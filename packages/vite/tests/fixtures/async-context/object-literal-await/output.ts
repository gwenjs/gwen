import { asyncContext as __asyncContext } from "@gwenjs/core/bootstrap";
import { onEnter } from "@gwenjs/core/scene";

onEnter(async () => { const [__wait, __resume, __leave] = __asyncContext(); try {
  const v = __resume(await __wait(()=>({ a: 1, /*@map*/ mark })));
  void v;
 } finally { __leave(); }});
