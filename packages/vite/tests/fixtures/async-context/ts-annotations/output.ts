import { asyncContext as __asyncContext } from "@gwenjs/core/bootstrap";
import type { GwenEngine } from "@gwenjs/schema";
import { onEnter } from "@gwenjs/core/scene";

onEnter(async (p?: Record<string, unknown>): Promise<void> => { const [__wait, __resume, __leave] = __asyncContext(); try {
  const engine: GwenEngine | undefined = undefined;
  void p;
  void engine;
  __resume(await __wait(()=>load(/*@map*/ mark)));
 } finally { __leave(); }});
