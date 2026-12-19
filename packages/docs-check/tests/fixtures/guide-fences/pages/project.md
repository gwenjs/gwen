# Project

**src/components/Position.ts**
```ts check
export const Position = { x: 0, y: 0 };
```

**src/components/index.ts**
```ts check
export * from "./Position";
```

**src/systems/Movement.ts**
```ts check
import { Position } from "../components";

export const moved: number = Position.x + 1;
```
