# Project B

**src/components/Position.ts**
```ts check
export const Position = { x: "left" };
```

**src/systems/Movement.ts**
```ts check
import { Position } from "../components/Position";

export const label: string = Position.x;
```
