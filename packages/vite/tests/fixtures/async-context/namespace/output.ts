import { asyncContext as __asyncContext } from "@gwenjs/core/bootstrap";
import * as S from "@gwenjs/core/scene";

S.onEnter(async () => { const [__wait, __resume, __leave] = __asyncContext(); try {
  __resume(await __wait(()=>load(/*@map*/ mark)));
 } finally { __leave(); }});
