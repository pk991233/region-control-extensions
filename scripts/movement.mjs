// Core brackets a boundary with interior and exterior positions. On gridded
// scenes these can be several pixels apart, even for a grid-aligned rectangle.
function fractionInside(token, region, {type, from, to}) {
  if (type === CONST.REGION_MOVEMENT_SEGMENTS.MOVE) return 1;
  const start = token.getCenterPoint(from);
  const end = token.getCenterPoint(to);
  const entering = type === CONST.REGION_MOVEMENT_SEGMENTS.ENTER;
  let low = 0;
  let high = 1;
  for (let i = 0; i < 24; i++) {
    const t = (low + high) / 2;
    const inside = region.testPoint({
      x: start.x + (end.x - start.x) * t,
      y: start.y + (end.y - start.y) * t,
      elevation: start.elevation + (end.elevation - start.elevation) * t
    });
    if (inside === entering) high = t;
    else low = t;
  }
  const boundary = (low + high) / 2;
  return entering ? 1 - boundary : boundary;
}

// V13 assigns an ID to each checkpoint and puts earlier checkpoint IDs in chain.
// At completion (or stop), recover just the segments already travelled on this move.
export function completedPath(movement) {
  if (!movement.chain?.length) return movement;
  const chain = new Set(movement.chain);
  const history = [...movement.history.recorded.waypoints, ...movement.history.unrecorded.waypoints];
  const first = history.findIndex(point => chain.has(point.movementId));
  if (first < 0) return movement;
  const start = Math.max(0, first - 1);
  return {
    origin: history[start],
    history: {recorded: {waypoints: history.slice(0, start)}, unrecorded: {waypoints: []}},
    passed: {waypoints: [...history.slice(start + 1), ...movement.passed.waypoints]}
  };
}

// Use Foundry's diagonal, hex-grid and elevation rules for the clipped path.
export function distanceInRegion(token, region, movement) {
  const path = [
    ...(movement.history?.recorded.waypoints ?? []),
    ...(movement.history?.unrecorded.waypoints ?? []),
    movement.origin
  ];
  const weights = new Map();
  let previous = movement.origin;
  for (const next of movement.passed.waypoints) {
    if (!CONFIG.Token.movement.actions[next.action]?.teleport) {
      for (const segment of token.segmentizeRegionMovementPath(region, [previous, next])) {
        const {from, to, action} = segment;
        path.push({...from, action}, {...to, action});
        weights.set(path.length - 1, fractionInside(token, region, segment));
      }
    }
    path.push(next);
    previous = next;
  }
  if (!weights.size) return 0;
  const measured = token.measureMovementPath(path).waypoints;
  let distance = 0;
  for (const [index, weight] of weights) distance += measured[index].backward.distance * weight;
  return distance;
}

export function countIntervals(total, interval) {
  const nearest = Math.round(total / interval);
  if (nearest > 0 && Math.abs(total - nearest * interval) <= interval * 1e-7) {
    return {count: nearest, remainder: 0};
  }
  const count = Math.floor(total / interval);
  return {count, remainder: total - count * interval};
}
