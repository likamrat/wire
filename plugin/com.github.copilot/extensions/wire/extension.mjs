import { createCanvas, joinSession } from "@github/copilot-sdk/extension";
import manifest from "./extension.json" with { type: "json" };
import { probeWire, wireOrigin } from "./wire-runtime.mjs";
import { createWaitingPage } from "./waiting-page.mjs";

const [declaration] = manifest.canvases;
const findWire = () => probeWire(wireOrigin());
const waiting = createWaitingPage(findWire);

await joinSession({
    canvases: {
        definitions: [createCanvas({
            ...declaration,
            // Idempotent: a reopen or provider reconnect resolves the same WIRE again.
            open: async () => {
                const wire = await findWire();
                if (wire) return { title: "WIRE", url: `${wire.origin}/` };
                return { title: "WIRE", url: await waiting.url() };
            },
        })],
    },
});
