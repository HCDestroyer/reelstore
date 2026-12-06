import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { parseOverlay } from "../src/overlay-model.js";

const core = createRequire(import.meta.url)("../src/overlay-core.cjs");

const layer = (id, extra = {}) => ({ id, name: id.toUpperCase(), format: "custom", zones: [{ id: "z", role: "box", x: 0, y: 0, w: 10, h: 10 }], slides: [{ id: "s", durationMs: 5000, contents: {} }], timing: { mode: "always", delayMs: 0, everyMs: 60_000, gapMs: 0 }, ...extra });
const overlay = () => ({
  id: "o",
  name: "O",
  layers: [layer("a"), layer("b"), layer("c")],
  scenes: [{ id: "s1", name: "Uno", layers: {} }, { id: "s2", name: "Dos", layers: {} }],
});
const run = (o, cmd) => core.applyCommand(o, cmd, 1000);

test("padOrder: the saved order first, unknown ids dropped, new buttons at the end", () => {
  const o = overlay();
  assert.deepEqual(core.padOrder(o, "layer"), ["a", "b", "c"]);
  o.controlOrder = { layers: ["c", "gone", "a"], scenes: [] };
  assert.deepEqual(core.padOrder(o, "layer"), ["c", "a", "b"]);
  assert.deepEqual(core.padOrder(o, "scene"), ["s1", "s2"]);
});

test("the pad command renames, recolours, hides and moves a button, and nothing about what it does changes", () => {
  const o = overlay();
  assert.deepEqual(run(o, { cmd: "pad", kind: "layer", id: "b", label: "  Mi logo  ", color: "pink" }), { ok: true, live: false, config: true });
  assert.deepEqual(o.layers[1].pad, { label: "Mi logo", color: "pink", hidden: false });
  assert.equal(o.layers[1].name, "B", "the layer's own name is not touched");
  run(o, { cmd: "pad", kind: "layer", id: "b", hidden: true });
  assert.equal(o.layers[1].pad.hidden, true);
  assert.equal(o.layers[1].pad.label, "Mi logo", "changing one thing keeps the others");
  run(o, { cmd: "pad", kind: "layer", id: "b", label: "", color: null, hidden: false });
  assert.equal(o.layers[1].pad, undefined, "back to the default look: nothing stored");
  run(o, { cmd: "pad", kind: "scene", id: "s2", label: "Pausa", color: "orange" });
  assert.deepEqual(o.scenes[1].pad, { label: "Pausa", color: "orange", hidden: false });
  assert.equal(o.live.layers.a.enabled, true, "the live state was not touched");
});

test("moving a button swaps it with its neighbour, stops at the ends and works for scenes", () => {
  const o = overlay();
  run(o, { cmd: "pad", kind: "layer", id: "a", move: 1 });
  assert.deepEqual(core.padOrder(o, "layer"), ["b", "a", "c"]);
  run(o, { cmd: "pad", kind: "layer", id: "a", move: 1 });
  assert.deepEqual(core.padOrder(o, "layer"), ["b", "c", "a"]);
  run(o, { cmd: "pad", kind: "layer", id: "a", move: 1 });
  assert.deepEqual(core.padOrder(o, "layer"), ["b", "c", "a"], "the last one cannot go further");
  run(o, { cmd: "pad", kind: "layer", id: "b", move: -1 });
  assert.deepEqual(core.padOrder(o, "layer"), ["b", "c", "a"], "nor the first one");
  run(o, { cmd: "pad", kind: "scene", id: "s1", move: 1 });
  assert.deepEqual(core.padOrder(o, "scene"), ["s2", "s1"]);
  assert.deepEqual(o.layers.map((l) => l.id), ["a", "b", "c"], "the stacking order of the layers is not the order of the buttons");
});

test("the pad command refuses what makes no sense", () => {
  const o = overlay();
  for (const bad of [
    { kind: "nope", id: "a" },
    { kind: "layer", id: "zzz" },
    { kind: "layer", id: "a", label: 5 },
    { kind: "layer", id: "a", label: "x".repeat(41) },
    { kind: "layer", id: "a", color: "chartreuse" },
    { kind: "layer", id: "a", hidden: "yes" },
    { kind: "layer", id: "a", move: 2 },
  ]) {
    const r = run(o, { cmd: "pad", ...bad });
    assert.equal(r.ok, false, JSON.stringify(bad));
  }
  assert.equal(o.layers[0].pad, undefined, "and nothing was changed");
});

test("the model keeps pads and the order, drops what does not exist, and refuses bad values", () => {
  const ctx = { mediaTypes: new Map(), sponsorIds: new Set() };
  const body = (extra, layerExtra = {}) => ({ name: "O", layers: [layer("a", layerExtra), layer("b")], scenes: [{ id: "s1", name: "Uno", layers: {} }], ...extra });
  const parsed = parseOverlay(body({ controlOrder: { layers: ["b", "ghost", "a", "b"], scenes: ["s1", "nope"] } }, { pad: { label: " Logo ", color: "blue", hidden: true } }), ctx);
  assert.deepEqual(parsed.layers[0].pad, { label: "Logo", color: "blue", hidden: true });
  assert.equal(parsed.layers[1].pad, null);
  assert.deepEqual(parsed.controlOrder, { layers: ["b", "a"], scenes: ["s1"] });
  assert.deepEqual(parseOverlay(body({}), ctx).controlOrder, { layers: [], scenes: [] });
  assert.equal(parseOverlay(body({}, { pad: { label: "", color: null, hidden: false } }), ctx).layers[0].pad, null, "an empty look is no look");
  for (const bad of [{ color: "mauve" }, { label: "x".repeat(41) }, { label: 3 }]) assert.throws(() => parseOverlay(body({}, { pad: bad }), ctx), /pad/, JSON.stringify(bad));
  assert.throws(() => parseOverlay(body({}, { pad: "red" }), ctx), /pad/);
});
