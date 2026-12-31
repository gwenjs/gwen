// One line with a unit edit, a dev flag and a token after them: the source map is read on it.
import { defineActor, definePrefab } from "@gwenjs/core/actor";

declare const __GWEN_DEV__: boolean;
declare const tailMark: number;

const Card = definePrefab([]);
export const Bullet = defineActor(Card, () => ({ on: __GWEN_DEV__, tail: tailMark }));
