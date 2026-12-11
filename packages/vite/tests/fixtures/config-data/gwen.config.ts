export default {
  hooks: {
    "build:done"() {
      Reflect.set(globalThis, "gwen-config-file-ran", "config-file-sentinel");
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
