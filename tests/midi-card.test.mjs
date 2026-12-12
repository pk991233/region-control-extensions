import test from "node:test";
import assert from "node:assert/strict";
import {registerLegacyDamageCards} from "../scripts/midi-card.mjs";

const ID = "region-control-extensions";

test("only a GM can resolve a card, and retrying a failed chat update cannot apply HP twice", async t => {
  t.mock.method(console, "error", () => {});
  const hooks = new Map();
  globalThis.Hooks = {on: (name, handler) => hooks.set(name, handler)};
  globalThis.game = {users: {activeGM: {isSelf: true}, get: id => ({isGM: id === "gm"})},
    i18n: {localize: key => key, format: key => key}, modules: new Map()};
  globalThis.CONFIG = {DND5E: {damageTypes: {piercing: {label: "Piercing"}}}};
  const actorFlags = new Map();
  const hp = {value: 30, temp: 0};
  let applies = 0;
  const actor = {
    system: {attributes: {hp}},
    getFlag: (_id, key) => actorFlags.get(key),
    unsetFlag: (_id, key) => actorFlags.delete(key),
    applyDamage: (damage, options) => {
      applies++;
      assert.ok(damage[0].properties.has("mgc"));
      assert.equal(options.midi.targetUuid, "Scene.s.Token.t");
      hp.value -= damage[0].value * options.multiplier;
      const updates = {"system.attributes.hp.value": hp.value, "system.attributes.hp.temp": 0};
      hooks.get("dnd5e.preApplyDamage")(actor, 0, updates, options);
      actorFlags.set("decisions.m",updates["flags." + ID + ".decisions.m"]);
    }
  };
  globalThis.fromUuid = async () => actor;
  const state = {card: {actor: "Actor.a", token:"Scene.s.Token.t", total: 8, type: "piercing"}};
  let failChat = true;
  const message = {
    id: "m", author: {isGM: true}, getFlag: (_id, key) => state[key],
    update: async changes => {
      if (failChat) throw Error("chat write interrupted");
      state.result = changes["flags." + ID + ".result"];
    }
  };
  // This test exercises resolution after Midi has been disabled, so only the basic summary is rendered.
  globalThis.document = {createElement: () => ({innerHTML:"", prepend() {}, append() {}, querySelector() {return null;}})};
  globalThis.ui = {notifications: {error() {}}};
  let job;
  registerLegacyDamageCards((_uuid, apply) => { job = Promise.resolve().then(apply); return job; });
  const change = {flags:{[ID]:{decision:{multiplier: 0.5}}}};
  const update = hooks.get("updateChatMessage");
  update(message,change,{},"player");
  assert.equal(job,undefined);
  update(message,change,{},"gm");
  await assert.rejects(job,/chat write interrupted/);
  assert.equal(hp.value,26);
  failChat = false;
  update(message,change,{},"gm");
  await job;
  assert.deepEqual(state.result,{multiplier:0.5,old:{value:30,temp:0},next:{value:26,temp:0}});
  assert.equal(applies,1);
  assert.equal(actorFlags.size,0);
});
