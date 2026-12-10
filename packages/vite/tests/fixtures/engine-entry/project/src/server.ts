import { run } from "./main.ts";

const result = await run();
const same = result.engines.length > 0 && result.engines.every((e) => e === result.engine);
console.log(`counter:${result.counter} sameEngine:${same}`);
process.exit(0);
