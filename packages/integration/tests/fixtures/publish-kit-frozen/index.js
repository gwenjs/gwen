// Built by gwenLibrary() of commit a8b91e121 from the kit of ../publish-kit. Never write it again.
import { asyncContext } from "@gwenjs/core/bootstrap";
import { Types, defineComponent } from "@gwenjs/core";
import { defineActor, definePrefab, onStart, useActor } from "@gwenjs/core/actor";
import { defineScene, onEnter, useSystem } from "@gwenjs/core/scene";
import { defineSystem, onUpdate, useQuery } from "@gwenjs/core/system";
// src/index.ts
var Height = /* @__PURE__ */ defineComponent({
	name: "drops:height",
	schema: { y: Types.f32 }
});
var Body = /* @__PURE__ */ definePrefab([{
	def: Height,
	defaults: { y: 10 }
}], { name: "Body" });
var Drop = /* @__PURE__ */ defineActor("Drop", Body, () => ({}));
/** A cloud lets one drop fall: its actor needs `Drop`. */
var Cloud = /* @__PURE__ */ defineActor("Cloud", Body, () => {
	const drops = useActor(Drop);
	onStart(() => {
		drops.spawn();
	});
	return {};
}, { deps: [Drop] });
/** A game that never imports it does not ship it. */
var Puddle = /* @__PURE__ */ defineActor("Puddle", Body, () => ({}));
var _gwen_q0 = [Height];
var Falling = /* @__PURE__ */ defineSystem("Falling", () => {
	const falling = useQuery(_gwen_q0);
	onUpdate((dt) => {
		for (const chunk of falling) for (let i = 0; i < chunk.count; i++) chunk.get(Height).y[i] -= dt;
	});
});
/** Which way a drop goes. A dev build warns on one that rises. */
function fallOf(speed) {
	if ((typeof __GWEN_DEV__ !== "undefined" ? __GWEN_DEV__ : globalThis.process?.env?.NODE_ENV !== "production") && speed < 0) console.warn("drops kit: a drop cannot rise");
	return speed < 0 ? "drops:rises" : "drops:falls";
}
/** Its drop falls once the scene has waited. */
var Rain = /* @__PURE__ */ defineScene("drops:rain", () => {
	useActor(Drop);
	useSystem(Falling());
	onEnter(async () => {
		const [__wait, __resume, __leave] = asyncContext();
		try {
			__resume(await __wait(() => Promise.resolve()));
			useActor(Drop).spawn();
		} finally {
			__leave();
		}
	});
});
/** A cloud in the sky. The scene does not name `Drop`: the cloud brings it. */
var Sky = /* @__PURE__ */ defineScene("drops:sky", () => {
	const clouds = useActor(Cloud);
	onEnter(() => {
		clouds.spawn();
	});
});
export { Cloud, Drop, Falling, Puddle, Rain, Sky, fallOf };
