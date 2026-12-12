import {completedPath, countIntervals, distanceInElevation, measureRegionPath} from "./movement.mjs";
import {combinedFormula, validFormula} from "./damage.mjs";
import {registerLegacyDamageCards} from "./midi-card.mjs";

const ID = "region-control-extensions";
const TYPE = ID + ".spikeGrowth";
const PREFIX = "RegionControlExtensions";
const actorQueues = new Map();
const progressUpdate = Symbol("regionDamageProgress");

async function queueActor(uuid, work) {
  const prior = actorQueues.get(uuid) ?? Promise.resolve();
  const pending = prior.catch(() => {}).then(work);
  actorQueues.set(uuid, pending);
  try { return await pending; }
  finally { if (actorQueues.get(uuid) === pending) actorQueues.delete(uuid); }
}

function notifyFailure(key, error, token) {
  console.error(ID, token.uuid, error);
  ui.notifications.error(game.i18n.format(PREFIX + "." + key, {token: token.name}));
}

class MovementDamage extends foundry.data.regionBehaviors.RegionBehaviorType {
  static LOCALIZATION_PREFIXES = [PREFIX];

  static defineSchema() {
    const {BooleanField, NumberField, StringField} = foundry.data.fields;
    return {
      gridInterval: new NumberField({nullable: true, min: 0.1, initial: null}),
      formula: new StringField({blank: true, initial: "", validate: value => validFormula(value)
        && (!value || Roll.validate(value)),
        validationError: PREFIX + ".InvalidFormula"}),
      damageType: new StringField({blank: true, initial: "",
        choices: () => ({"": "", ...Object.fromEntries(Object.entries(CONFIG.DND5E.damageTypes)
          .map(([id, type]) => [id, type.label ?? type]))})}),
      minElevation: new NumberField({nullable: true, initial: null}),
      maxElevation: new NumberField({nullable: true, initial: null}),
      showRoll: new BooleanField({initial: true})
    };
  }

  static validateJoint(data) {
    super.validateJoint(data);
    const {minElevation, maxElevation} = data;
    if (minElevation != null && maxElevation != null && minElevation > maxElevation) {
      throw new Error(game.i18n.localize(PREFIX + ".InvalidElevationRange"));
    }
  }
}

function configureBehaviorSheet(sheet, element) {
  if (sheet.document.type !== TYPE || !sheet.isEditable) return;
  const input = name => element.querySelector('[name="system.' + name + '"]');
  const fields = input("gridInterval")?.closest(".form-group");
  if (!fields || element.querySelector("[data-rce-preset]")) return;
  const min = input("minElevation");
  const max = input("maxElevation");
  const checkRange = () => max.setCustomValidity(min.valueAsNumber > max.valueAsNumber
    ? game.i18n.localize(PREFIX + ".InvalidElevationRange") : "");
  min.addEventListener("input", checkRange);
  max.addEventListener("input", checkRange);
  checkRange();
  const group = document.createElement("div");
  group.className = "form-group";
  const select = document.createElement("select");
  select.dataset.rcePreset = "";
  select.id = sheet.id + "-rce-preset";
  const label = document.createElement("label");
  label.htmlFor = select.id;
  label.textContent = game.i18n.localize(PREFIX + ".PresetLabel");
  select.add(new Option(game.i18n.localize(PREFIX + ".Manual"), ""));
  select.add(new Option(game.i18n.localize(PREFIX + ".SpikeGrowth"), "spikeGrowth"));
  select.addEventListener("change", () => {
    if (select.value !== "spikeGrowth") return;
    for (const [name, value] of Object.entries({gridInterval: "1", formula: "2d4", damageType: "piercing"})) {
      input(name).value = value;
    }
    // This is a fill action. The editable fields are the saved configuration.
    select.value = "";
  });
  group.append(label, select);
  fields.before(group);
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
  if (!(gridInterval > 0 && formula && damageType)) return;
  const grid = token.parent.grid;
  const interval = gridInterval * grid.distance;
  const key = ["progress", token.parent.id, token.id, behavior.region.id, behavior.id].join(".");
  const old = actor.getFlag(ID, key);
  if (old?.movement === movementId) return;
  const carry = old?.interval === interval ? old.remainder : 0;
  const {count, remainder} = countIntervals(distance + carry, interval);
  const state = {movement: movementId, interval, remainder};
  if (!count) {
    await actor.setFlag(ID, key, state);
    return;
  }
  const roll = await new Roll(combinedFormula(formula, count)).evaluate();
  if (!Number.isFinite(roll.total)) throw new Error("Invalid damage total");
  const total = Math.max(0, roll.total);
  const damage = [{type: damageType, value: total, properties: new Set(["mgc"])}];
  const midi = game.modules.get("midi-qol");
  if (midi?.active) {
    const api = midi.api ?? globalThis.MidiQOL;
    if (typeof api?.applyTokenDamage !== "function") throw new Error("MidiQOL.applyTokenDamage is unavailable");
    // Midi owns HP updates, player/GM cards and undo. Do not replay a dispatched movement
    // if the GM socket fails after the HP update but before card creation completes.
    await actor.setFlag(ID, key, state);
    const target = token.object ?? {document: token, actor};
    await api.applyTokenDamage(damage, total, new Set([target]), null, new Set());
  } else {
    const path = "flags." + ID + "." + key;
    await actor.applyDamage(damage, {[progressUpdate]: {path, state}});
    if (actor.getFlag(ID, key)?.movement !== movementId) await actor.setFlag(ID, key, state);
  }
  if (showRoll) {
    try { await postRoll(roll, token, behavior); }
    catch (error) { notifyFailure("ChatError", error, token); }
  }
}

function handleMovement(token, movement) {
  if (!game.users.activeGM?.isSelf || !token.actor || movement.pending.waypoints.length
    || !movement.passed.waypoints.length
    || movement.method === "undo" || movement.method === "paste") return;
  const path = completedPath(movement);
  const movementId = movement.chain?.[0] ?? movement.id;
  const jobs = [];
  for (const region of token.parent.regions) {
    const behaviors = region.behaviors.filter(behavior => behavior.type === TYPE && behavior.active
      && behavior.system.gridInterval > 0 && behavior.system.formula && behavior.system.damageType);
    if (!behaviors.length) continue;
    const segments = measureRegionPath(token, region, path);
    for (const behavior of behaviors) {
      const {minElevation, maxElevation} = behavior.system;
      const distance = distanceInElevation(segments, minElevation, maxElevation);
      if (distance > 0) jobs.push({behavior, distance});
    }
  }
  if (!jobs.length) return;
  // Linked tokens and overlapping regions can update the same actor at the same time.
  return queueActor(token.actor.uuid, async () => {
    for (const {behavior, distance} of jobs) {
      try { await settle(token, behavior, distance, movementId); }
      catch (error) { notifyFailure("DamageError", error, token); }
    }
  });
}

Hooks.once("init", () => {
  if (game.release.generation !== 13 || game.system.id !== "dnd5e" || !game.system.version.startsWith("5.")) return;
  CONFIG.RegionBehavior.dataModels[TYPE] = MovementDamage;
  CONFIG.RegionBehavior.typeLabels[TYPE] = PREFIX + ".Name";
  CONFIG.RegionBehavior.typeIcons[TYPE] = "fa-solid fa-seedling";
  Hooks.on("moveToken", handleMovement);
  Hooks.on("stopToken", token => handleMovement(token, token.movement));
  Hooks.on("renderRegionBehaviorConfig", configureBehaviorSheet);
  registerLegacyDamageCards(queueActor);
  Hooks.on("dnd5e.preApplyDamage", (_actor, _amount, updates, options) => {
    const receipt = options?.[progressUpdate];
    if (receipt) updates[receipt.path] = receipt.state;
  });
});
