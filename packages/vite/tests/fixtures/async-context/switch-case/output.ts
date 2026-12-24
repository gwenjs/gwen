import { asyncContext as __asyncContext } from "@gwenjs/core/bootstrap";
import { onEnter } from "@gwenjs/core/scene";

onEnter(async () => { const [__wait, __resume, __leave] = __asyncContext(); try {
  switch (kind) {
    case 1:
      __resume(await __wait(()=>load(/*@map*/ mark)));
      break;
  }
 } finally { __leave(); }});
