const dice = /^(\d*)d([1-9]\d*)(?:\s*([+-])\s*(\d+))?$/i;

export function validFormula(value) {
  return value === "" || /^\d+$/.test(value) || dice.test(value);
}

export function combinedFormula(formula, count) {
  if (/^\d+$/.test(formula)) return String(Number(formula) * count);
  const match = dice.exec(formula);
  if (!match) throw new Error("Invalid movement damage formula");
  const [, quantity, faces, sign, modifier] = match;
  const totalDice = Number(quantity || 1) * count;
  return totalDice + "d" + faces + (modifier ? " " + sign + " " + Number(modifier) * count : "");
}
