declare global {
  var __configFileRan: string | undefined;
}

export default {
  hooks: {
    "build:done"() {
      globalThis.__configFileRan = "config-file-sentinel";
    },
  },
  plugins: [
    { src: "/src/plugin-a.ts", export: "PluginA", options: { tag: "a" } },
    {
      src: "/src/plugin-dev.ts",
      export: "PluginDev",
      options: { tag: "config-dev-only-sentinel" },
      devOnly: true,
    },
  ],
};
