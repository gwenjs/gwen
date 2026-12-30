import { defineConfig } from "@gwenjs/app";
import coins from "coins-kit/module";

export default defineConfig({ modules: [coins({ worth: 5 })] });
