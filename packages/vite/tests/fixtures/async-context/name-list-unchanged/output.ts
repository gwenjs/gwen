import { asyncContext as __asyncContext } from "@gwenjs/core/bootstrap";
import { onUpdate } from "@gwenjs/core/system";
import { onEnter, onTransitionEnter, onTransitionExit } from "@gwenjs/core/scene";

onUpdate(async () => {
  await frame();
});

onTransitionExit(async () => {
  await leave();
});

onTransitionEnter(async () => {
  await enterScene();
});

onEnter(async () => { const [__wait, __resume, __leave] = __asyncContext(); try {
  __resume(await __wait(()=>load(/*@map*/ mark)));
 } finally { __leave(); }});
