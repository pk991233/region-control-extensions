import {countIntervals, distanceInRegion} from "./movement.mjs";

const ID = "region-control-extensions";
const TYPE = ID + ".spikeGrowth";
const PREFIX = "RegionControlExtensions";
const actorQueues = new Map();
const progressUpdate = Symbol("regionDamageProgress");

function notifyFailure(key, error, token) {
  console.error(ID, token.uuid, error);
  ui.notifications.error(game.i18n.format(PREFIX + "." + key, {token: token.name}));
}

function validFormula(value) {
  return /^(?:\d+|\d*d[1-9]\d*(?:\s*[+-]\s*\d+)?)$/i.test(value.trim()) && Roll.validate(value);
}

class SpikeGrowth extends foundry.data.regionBehaviors.RegionBehaviorType {
  static LOCALIZATION_PREFIXES = [PREFIX];

  static defineSchema() {
    const {BooleanField, NumberField, StringField} = foundry.data.fields;
    return {
      gridInterval: new NumberField({required: true, nullable: false, min: 0.1, initial: 1}),
      formula: new StringField({required: true, blank: false, initial: "2d4", validate: validFormula,
        validationError: PREFIX + ".InvalidFormula"}),
      damageType: new StringField({required: true, blank: false, initial: "piercing",
        choices: () => Object.fromEntries(Object.entries(CONFIG.DND5E.damageTypes).map(([id, type]) =>
          [id, type.label ?? type]))}),
      showRoll: new BooleanField({initial: true})
    };
  }
}

async function postRoll(roll, token, behavior) {
  const escape = foundry.utils.escapeHTML;
  const flavor = game.i18n.format(PREFIX + ".RollFlavor", {
    region: escape(behavior.region.name), behavior: escape(behavior.name),
    type: escape(game.i18n.localize(CONFIG.DND5E.damageTypes[behavior.system.damageType].label))
  });
  const speaker = ChatMessage.getSpeaker({scene: token.parent, token, actor: token.actor});
  await roll.toMessage({speaker, flavor}, {rollMode: token.hidden ? "gmroll" : game.settings.get("core", "rollMode")});
}

async function settle(token, behavior, distance, movementId) {
  const actor = token.actor;
  if (!actor?.system.attributes?.hp || !behavior.active) return;
  const {gridInterval, formula, damageType, showRoll} = behavior.system;
  const grid = token.parent.grid;
  const interval = gridInterval * grid.distance;
  const key = ["progress", token.parent.id, token.id, behavior.region.id, behavior.id].join(".");
  const old = actor.getFlag(ID, key);
  let remaining, remainder;
  if (old?.movement === movementId) {
    ({remaining, remainder} = old);
  } else {
    const carry = old?.interval === interval ? old.remainder : 0;
    ({count: remaining, remainder} = countIntervals(distance + carry, interval));
    if (!remaining) {
      await actor.setFlag(ID, key, {movement: movementId, interval, remainder, remaining});
      return;
    }
  }
  // Apply each instance independently so resistance, temp HP and other dnd5e hooks
  // see one hit per interval. Commit the receipt in the same update as the HP.
  while (remaining > 0) {
    const roll = await new Roll(formula).evaluate();
    if (!Number.isFinite(roll.total)) throw new Error("Invalid damage total");
    const state = {movement: movementId, interval, remainder, remaining: --remaining};
    const path = "flags." + ID + "." + key;
    await actor.applyDamage([{type: damageType, value: Math.max(0, roll.total), properties: new Set(["mgc"])}],
      {[progressUpdate]: {path, state}});
    const saved = actor.getFlag(ID, key);
    // If another module cancelled the damage, respect the cancellation and mark it handled.
    if (saved?.movement !== movementId || saved.remaining !== remaining) await actor.setFlag(ID, key, state);
    if (showRoll) {
      try { await postRoll(roll, token, behavior); }
      catch (error) { notifyFailure("ChatError", error, token); }
    }
  }
}

function handleMovement(token, movement) {
  if (!game.users.activeGM?.isSelf || !token.actor || !movement.passed.waypoints.length
    || movement.method === "undo" || movement.method === "paste") return;
  const jobs = [];
  for (const region of token.parent.regions) {
    const behaviors = region.behaviors.filter(behavior => behavior.type === TYPE && behavior.active);
    if (!behaviors.length) continue;
    const distance = distanceInRegion(token, region, movement);
    if (distance > 0) for (const behavior of behaviors) jobs.push({behavior, distance});
  }
  if (!jobs.length) return;
  // Linked tokens and overlapping regions can update the same actor at the same time.
  const key = token.actor.uuid;
  const prior = actorQueues.get(key) ?? Promise.resolve();
  const pending = prior.then(async () => {
    for (const {behavior, distance} of jobs) {
      try { await settle(token, behavior, distance, movement.id); }
      catch (error) { notifyFailure("DamageError", error, token); }
    }
  });
  actorQueues.set(key, pending);
  pending.finally(() => { if (actorQueues.get(key) === pending) actorQueues.delete(key); });
}

Hooks.once("init", () => {
  if (game.release.generation !== 13 || game.system.id !== "dnd5e" || !game.system.version.startsWith("5.")) return;
  CONFIG.RegionBehavior.dataModels[TYPE] = SpikeGrowth;
  CONFIG.RegionBehavior.typeLabels[TYPE] = PREFIX + ".Name";
  CONFIG.RegionBehavior.typeIcons[TYPE] = "fa-solid fa-seedling";
  Hooks.on("moveToken", handleMovement);
  Hooks.on("dnd5e.preApplyDamage", (_actor, _amount, updates, options) => {
    const receipt = options?.[progressUpdate];
    if (receipt) updates[receipt.path] = receipt.state;
  });
});
