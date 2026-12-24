import { asyncContext as __asyncContext } from "@gwenjs/core/bootstrap";
import { onEnter } from "@gwenjs/core/scene";

const router = {
  onEnter(_fn: unknown) {},
};

router.onEnter(async () => {
  await skipped();
});

onEnter(async () => { const [__wait, __resume, __leave] = __asyncContext(); try {
  __resume(await __wait(()=>load(/*@map*/ mark)));
 } finally { __leave(); }});
