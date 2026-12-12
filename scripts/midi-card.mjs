// Only v0.3.0 messages use these controls. New damage cards belong to Midi-QOL.
const ID = "region-control-extensions";
const choices = new Map([[1, "Full"], [0.5, "Half"], [2, "Double"], [0, "None"]]);
const receipt = Symbol("regionCardReceipt");
const i18n = key => game.i18n.localize("RegionControlExtensions.Card." + key);
const format = (key, data) => game.i18n.format("RegionControlExtensions.Card." + key, data);
const typed = card => [{type: card.type, value: card.total, properties: new Set(["mgc"])}];
const options = (card, multiplier) => ({
  multiplier, invertHealing: true, midi: {targetUuid: card.token, isHit: true, saved: false, saveMultiplier: 1}
});

function hp(actor) {
  const {value, temp} = actor.system.attributes.hp;
  return {value, temp: temp ?? 0};
}

async function cardContent(card, result) {
  const {old, next} = result;
  const hpDamage = old.value - next.value;
  const tempDamage = old.temp - next.temp;
  const row = {
    tokenImg: card.img, displayUuid: card.actor.replaceAll(".", ""), tokenId: card.token.split(".").at(-1),
    dmgSign: "−", hpDamage, abshpDamage: Math.abs(hpDamage), tempDamage, absDamage: Math.abs(hpDamage + tempDamage),
    totalDamage: hpDamage + tempDamage, rawTotalDamage: card.total,
    hpChanged: hpDamage !== 0, tempHpChanged: tempDamage !== 0, noChange: !hpDamage && !tempDamage,
    damageItem: {oldHP: old.value, newHP: next.value, oldTempHP: old.temp, newTempHP: next.temp}
  };
  const root = document.createElement("div");
  const heading = document.createElement("strong");
  heading.textContent = format("Amount", {name: card.name, region: card.region, total: card.total,
    type: game.i18n.localize(CONFIG.DND5E.damageTypes[card.type]?.label ?? card.type)});
  const status = format("Resolved", {choice: i18n(choices.get(result.multiplier))});
  const midi = game.modules.get("midi-qol");
  const classic = midi?.api?.configSettings?.().damageCardStyle === "classic";
  // Render the same GM template as Midi, without registering its snapshot-based apply/undo handlers.
  // The target may have taken other damage by the time this pending card is confirmed.
  if (midi?.active) {
    try {
      const template = "modules/midi-qol/templates/damage-results" + (classic ? "-classic" : "") + ".html";
      root.innerHTML = await foundry.applications.handlebars.renderTemplate(template, {
        damageApplied: status, damageWasApplied: true, damageList: [row], needsButtonAll: false
      });
    } catch (error) { console.warn(ID, "Using basic damage card", error); }
  }
  if (!root.innerHTML) {
    const summary = document.createElement("p");
    summary.textContent = status + " · " + format("Health", {old: old.value, next: next.value,
      temp: old.temp, nextTemp: next.temp});
    root.append(summary);
  }
  root.prepend(heading);
  const nativeSelect = root.querySelector('select[id^="dmg-multiplier-"]');
  const nativeApply = root.querySelector('button[id^="apply-"]');
  const reverse = root.querySelector('button[id^="reverse-"]');
  if (classic && reverse) {
    reverse.closest("td")?.remove();
    root.querySelector("thead th:last-child")?.remove();
  } else reverse?.remove();
  if (classic && nativeSelect && nativeApply) {
    nativeSelect.closest("td")?.remove();
    nativeApply.closest("td")?.remove();
    root.querySelectorAll("thead th:not(:first-child)").forEach(th => th.remove());
  } else { nativeSelect?.remove(); nativeApply?.remove(); }
  return root.innerHTML;
}

async function resolve(message, card, multiplier) {
  if (message.getFlag(ID, "result")) return;
  const actor = await fromUuid(card.actor);
  if (!actor?.system.attributes?.hp) throw new Error(i18n("TargetMissing"));
  // Store the receipt and HP in the same actor update. A retry can finish updating chat safely.
  const key = "decisions." + message.id;
  let result = actor.getFlag(ID, key);
  if (!result) {
    const old = hp(actor);
    result = {multiplier, old, next: old};
    if (multiplier > 0) {
      await actor.applyDamage(typed(card), {...options(card, multiplier),
        [receipt]: {path: "flags." + ID + "." + key, result}});
      result = actor.getFlag(ID, key);
      if (!result) throw new Error(i18n("Cancelled"));
    }
  }
  await message.update({content: await cardContent(card, result), ["flags." + ID + ".result"]: result});
  if (actor.getFlag(ID, key)) await actor.unsetFlag(ID, key);
}

export function registerLegacyDamageCards(queueActor) {
  Hooks.on("dnd5e.preApplyDamage", (_actor, _amount, updates, options) => {
    const data = options?.[receipt];
    if (!data) return;
    const next = {value: updates["system.attributes.hp.value"], temp: updates["system.attributes.hp.temp"] ?? 0};
    updates[data.path] = {...data.result, next};
  });
  Hooks.on("renderChatMessageHTML", (message, html) => {
    if (!game.user.isGM || !message.author?.isGM || !message.getFlag(ID, "card") || message.getFlag(ID, "result")) return;
    const button = html.querySelector("[data-rce-apply]");
    const select = html.querySelector("[data-rce-multiplier]");
    if (!button || !select) return;
    button.addEventListener("click", async () => {
      button.disabled = true;
      try {
        await message.setFlag(ID, "decision", {multiplier: Number(select.value), nonce: foundry.utils.randomID()});
      } catch (error) { ui.notifications.error(error.message); }
      finally { button.disabled = false; }
    });
  });
  Hooks.on("updateChatMessage", (message, changes, _options, userId) => {
    const decision = changes.flags?.[ID]?.decision;
    const card = message.getFlag(ID, "card");
    if (!game.users.activeGM?.isSelf || !game.users.get(userId)?.isGM || !message.author?.isGM
      || !card || !choices.has(decision?.multiplier) || message.getFlag(ID, "result")) return;
    queueActor(card.actor, () => resolve(message, card, decision.multiplier)).catch(error => {
      console.error(ID, error);
      ui.notifications.error(format("Error", {name: card.name, reason: error.message}));
    });
  });
}
