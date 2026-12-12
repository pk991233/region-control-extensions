import test from "node:test";
import assert from "node:assert/strict";

test("a movement uses Midi's world policy once even if its reply is lost", async t => {
  const hooks = new Map();
  globalThis.Hooks = {once: (key, fn) => hooks.set(key, fn), on: (key, fn) => hooks.set(key, fn)};
  globalThis.foundry = {data: {regionBehaviors: {RegionBehaviorType: class {}}}};
  globalThis.CONFIG = {RegionBehavior: {dataModels: {}, typeLabels: {}, typeIcons: {}},
    Token: {movement: {actions: {walk: {}}}}};
  globalThis.CONST = {REGION_MOVEMENT_SEGMENTS: {MOVE: 0}};
  const flags = new Map();
  const actor = {uuid: "Actor.a", system: {attributes: {hp: {value: 100}}},
    getFlag: (_id, key) => flags.get(key), setFlag: (_id, key, state) => flags.set(key, state)};
  const region = {id: "r"};
  region.behaviors = [{id: "b", region, type: "region-control-extensions.spikeGrowth", active: true,
    system: {gridInterval: 1, formula: "2d4", damageType: "piercing", showRoll: false}}];
  const token = {id: "t", actor, object: null, parent: {id: "s", regions: [region], grid: {distance: 5}},
    segmentizeRegionMovementPath: (_region, [from, to]) => [{from, to, type: 0, action: "walk"}],
    measureMovementPath: points => ({waypoints: points.map((p, i) => ({
      backward: {distance: i ? p.x - points[i - 1].x : 0}
    }))})};
  const applyTokenDamage = t.mock.fn(async () => { throw new Error("reply lost"); });
  const notice = t.mock.fn();
  t.mock.method(console, "error", () => {});
  globalThis.game = {release: {generation: 13}, system: {id: "dnd5e", version: "5.3.3"},
    users: {activeGM: {isSelf: true}}, i18n: {format: key => key},
    modules: new Map([["midi-qol", {active: true, api: {applyTokenDamage}}]])};
  globalThis.ui = {notifications: {error: notice}};
  const formulas = [];
  globalThis.Roll = class {
    constructor(formula) { formulas.push(formula); }
    async evaluate() { return {total: 23}; }
  };
  await import("../scripts/main.mjs");
  hooks.get("init")();
  const movement = {id: "move", origin: {x: 0}, passed: {waypoints: [{x: 25, action: "walk"}]}, pending: {waypoints: []}};
  await hooks.get("moveToken")(token, movement);
  await hooks.get("moveToken")(token, movement);
  assert.deepEqual(formulas, ["10d4"]);
  assert.equal(notice.mock.callCount(), 1);
  assert.equal(applyTokenDamage.mock.callCount(), 1);
  const [detail, total, targets, item, saves, override] = applyTokenDamage.mock.calls[0].arguments;
  assert.deepEqual(detail, [{type: "piercing", value: 23, properties: new Set(["mgc"])}]);
  assert.equal(total, 23);
  assert.deepEqual([...targets], [{document: token, actor}]);
  assert.equal(item, null);
  assert.equal(saves.size, 0);
  assert.equal(override, undefined);
});
