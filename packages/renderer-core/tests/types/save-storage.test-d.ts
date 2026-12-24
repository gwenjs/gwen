import { expectTypeOf } from "vitest";
import { indexedDbStorage } from "@gwenjs/renderer-core";
import type { GwenProvides } from "@gwenjs/schema";

// A plugin provides it as the `saveStorage` service.
expectTypeOf(indexedDbStorage()).toExtend<GwenProvides["saveStorage"]>();
