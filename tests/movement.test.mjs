import assert from "node:assert/strict";
import test from "node:test";
import {countIntervals, distanceInElevation, measureRegionPath} from "../scripts/movement.mjs";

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
  const distance = distanceInElevation(measureRegionPath(token,region,move));
  assert.ok(Math.abs(distance - 30) < 1e-7);
  assert.deepEqual(countIntervals(distance, 5), {count:6,remainder:0});
});

test("teleporting across the same region has zero travelled distance", () => {
  const move = {origin:point(0), passed:{waypoints:[{...point(800),action:"teleport"}]}};
  assert.equal(distanceInElevation(measureRegionPath(token,region,move)),0);
});

test("flat paths include either height boundary, including zero and negative heights", () => {
  const at = height => [{start: 0, end: 1, distance: 5, from: height, to: height}];
  assert.equal(distanceInElevation(at(0), 0, 0), 5);
  assert.equal(distanceInElevation(at(-2.5), -2.5, 0), 5);
  assert.equal(distanceInElevation(at(-3), -2.5, null), 0);
  assert.equal(distanceInElevation(at(0.1), null, 0), 0);
  assert.equal(distanceInElevation(at(100)), 5);
});

test("height overlap is intersected with the region's share of each segment", () => {
  const up = {from: -10, to: 10, start: 0.25, end: 1, distance: 20};
  const down = {from: 10, to: -10, start: 0, end: 0.75, distance: 20};
  assert.equal(distanceInElevation([up, down], -7.5, 2.5), 15);
  assert.equal(distanceInElevation([up, down], null, -5), 0);
  assert.equal(distanceInElevation([up, down], 5, null), 10);
  assert.equal(distanceInElevation([up, down], 0, 0), 0);
});

test("partial and multi-interval movements preserve the remainder", () => {
  const first = countIntervals(2.5, 5);
  assert.deepEqual(first, {count:0,remainder:2.5});
  assert.deepEqual(countIntervals(first.remainder + 14, 5), {count:3,remainder:1.5});
});
