import { executeAsync as __executeAsync } from "@gwenjs/core/bootstrap";
import { onEnter } from "@gwenjs/core/scene";

const handler = async () => {
  await skipped();
};

onEnter(handler);

onEnter(async () => { let __temp, __restore;
  ;(([__temp,__restore]=__executeAsync(()=>load(/*@map*/ mark))),await __temp,__restore());
});
