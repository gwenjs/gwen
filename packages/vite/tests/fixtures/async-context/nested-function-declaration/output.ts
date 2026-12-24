import { asyncContext as __asyncContext } from "@gwenjs/core/bootstrap";
import { onEnter } from "@gwenjs/core/scene";

onEnter(async () => { const [__wait, __resume, __leave] = __asyncContext(); try {
  async function inner() {
    await skipped();
  }
  class Box {
    async method() {
      await skipped();
    }
  }
  void inner;
  void Box;
  __resume(await __wait(()=>load(/*@map*/ mark)));
 } finally { __leave(); }});
