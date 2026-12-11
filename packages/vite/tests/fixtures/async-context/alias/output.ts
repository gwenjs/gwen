import { executeAsync as __executeAsync } from "@gwenjs/core/bootstrap";
import { onEnter as enter } from "@gwenjs/core/scene";

enter(async () => { let __temp, __restore;
  ;(([__temp,__restore]=__executeAsync(()=>load(/*@map*/ mark))),await __temp,__restore());
});
