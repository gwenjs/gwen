/**
 * @file The dev side of the engine seam: frame timing, the engine-local count, the hot-swap
 * service reason, the introspection service and the plugin host of a swap.
 *
 * @module
 */

import { fillEngineDev } from "../engine/dev-seam.js";
import { claimName, refuseSecond } from "../hmr/actor-names.js";
import { noteEngineLocal } from "../hmr/engine-local-count.js";
import { systemInstalls } from "../hmr/installs.js";
import { pluginHostOf, rememberPluginHost } from "../hmr/plugin-host.js";
import { hotServiceReason } from "../hmr/plugin-swap.js";
import { createIntrospection } from "./provider.js";
import { entityRows } from "./rows.js";
import { beginPass, peekTiming, setPassOn } from "./timing-store.js";

/** Put the dev side in the engine layer. `installDev` calls it. */
export function installEngineDev(): void {
  fillEngineDev({
    beginPass,
    setPassOn,
    noteEngineLocal,
    serviceReason: hotServiceReason,
    claimName,
    refuseSecond: (engine, plugin) =>
      refuseSecond(pluginHostOf(engine)?.named(plugin.name), plugin),
    attach(host) {
      const { engine } = host;
      if (__GWEN_DEV__) {
        host.provide(
          createIntrospection({
            subscribe: host.subscribe,
            debug: host.debug,
            maxPageSize: host.maxPageSize,
            state: host.state,
            frameCount: host.frameCount,
            entityCount: host.entityCount,
            plugins: host.plugins,
            isolated: host.isolated,
            serviceKeys: host.serviceKeys,
            serviceOwner: host.serviceOwner,
            components: host.components,
            systems: () => [...(systemInstalls.peek(engine)?.values() ?? [])],
            timing: (id) => peekTiming(engine, id),
            hooks: host.hooks,
            rows: entityRows(engine, host.bridge, host.entities),
            onStop: host.onStop,
          }),
        );
      }
      rememberPluginHost(engine, { named: host.named, ownedKeys: host.ownedKeys });
    },
  });
}
