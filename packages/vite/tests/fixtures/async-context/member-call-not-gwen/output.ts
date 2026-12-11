import { executeAsync as __executeAsync } from "@gwenjs/core/bootstrap";
import { onEnter } from "@gwenjs/core/scene";

const router = {
  onEnter(_fn: unknown) {},
};

router.onEnter(async () => {
  await skipped();
});

onEnter(async () => { let __temp, __restore;
  ;(([__temp,__restore]=__executeAsync(()=>load(/*@map*/ mark))),await __temp,__restore());
});
