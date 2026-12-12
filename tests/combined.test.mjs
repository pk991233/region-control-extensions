import assert from "node:assert/strict";
import test from "node:test";
import {combinedFormula, validFormula} from "../scripts/damage.mjs";
import {completedPath} from "../scripts/movement.mjs";

test("scale both dice and flat modifiers in one roll", () => {
  assert.equal(combinedFormula("2d4", 5), "10d4");
  assert.equal(combinedFormula("d6 + 2", 5), "5d6 + 10");
  assert.equal(combinedFormula("1D8-3", 3), "3d8 - 9");
  assert.equal(combinedFormula("3", 5), "15");
  assert.equal(validFormula(""), true);
  assert.equal(validFormula("2d4 garbage"), false);
});

test("chained movement includes earlier checkpoints and excludes prior moves and pending waypoints", () => {
  const history = [{x: 0, movementId: "old"}, {x: 100, movementId: "old"},
    {x: 300, movementId: "first"}, {x: 400, movementId: "second"}];
  const path = completedPath({chain: ["first","second"], history: {recorded: {waypoints: history},
    unrecorded: {waypoints: []}}, origin: history.at(-1), passed: {waypoints: [{x: 600}]},
    pending: {waypoints: [{x: 900}]}});
  assert.equal(path.origin.x, 100);
  assert.deepEqual(path.passed.waypoints.map(p => p.x), [300,400,600]);
});
