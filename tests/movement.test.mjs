import assert from "node:assert/strict";
import test from "node:test";
import {countIntervals, distanceInRegion} from "../scripts/movement.mjs";

globalThis.CONST = {REGION_MOVEMENT_SEGMENTS: {ENTER: 1, MOVE: 0, EXIT: -1}};
globalThis.CONFIG = {Token: {movement: {actions: {walk: {}, teleport: {teleport: true}}}}};
const point = x => ({x, y: 0, elevation: 0, action: "walk"});
const region = {testPoint: ({x}) => x >= 100 && x < 700};
const token = {
  getCenterPoint: p => p,
  segmentizeRegionMovementPath() {
    return [[1, 99, 101], [0, 101, 699], [-1, 699, 701]].map(([type, a, b]) =>
      ({type, from: point(a), to: point(b), action: "walk"}));
  },
  measureMovementPath(path) {
    return {waypoints: path.map((p,i) => ({
      backward: i ? {distance: Math.abs(p.x - path[i - 1].x) / 20} : null
    }))};
  }
};

test("a complete crossing of six spaces includes both clipped boundary pixels", () => {
  const move = {origin:point(0), passed:{waypoints:[point(800)]}};
  const distance = distanceInRegion(token,region,move);
  assert.ok(Math.abs(distance - 30) < 1e-7);
  assert.deepEqual(countIntervals(distance, 5), {count:6,remainder:0});
});

test("teleporting across the same region has zero travelled distance", () => {
  const move = {origin:point(0), passed:{waypoints:[{...point(800),action:"teleport"}]}};
  assert.equal(distanceInRegion(token,region,move),0);
});

test("partial and multi-interval movements preserve the remainder", () => {
  const first = countIntervals(2.5, 5);
  assert.deepEqual(first, {count:0,remainder:2.5});
  assert.deepEqual(countIntervals(first.remainder + 14, 5), {count:3,remainder:1.5});
});
