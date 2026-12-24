import { asyncContext as __asyncContext } from "@gwenjs/core/bootstrap";
import { withAsyncContext } from "@gwenjs/core";

withAsyncContext(async () => { const [__wait, __resume, __leave] = __asyncContext(); try {
  __resume(await __wait(()=>work(/*@map*/ mark)));
 } finally { __leave(); }});
