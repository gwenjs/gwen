import { asyncContext as __asyncContext } from "@gwenjs/core/bootstrap";
import { onEnter } from "@gwenjs/core/scene";

export function inner(value: number) {
  const onEnter = (fn: () => Promise<void>) => fn();
  onEnter(async () => {
    await skipped();
  });
  return value;
}

onEnter(async () => { const [__wait, __resume, __leave] = __asyncContext(); try {
  __resume(await __wait(()=>load(/*@map*/ mark)));
 } finally { __leave(); }});
