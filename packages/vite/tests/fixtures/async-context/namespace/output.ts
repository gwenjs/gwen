import { executeAsync as __executeAsync } from "@gwenjs/core/bootstrap";
import * as S from "@gwenjs/core/scene";

S.onEnter(async () => { let __temp, __restore;
  ;(([__temp,__restore]=__executeAsync(()=>load(/*@map*/ mark))),await __temp,__restore());
});
