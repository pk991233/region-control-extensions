// Core brackets a boundary with interior and exterior positions. On gridded
// scenes these can be several pixels apart, even for a grid-aligned rectangle.
function intervalInside(token, region, {type, from, to}) {
  if (type === CONST.REGION_MOVEMENT_SEGMENTS.MOVE) return [0, 1];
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
  return entering ? [boundary, 1] : [0, boundary];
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
export function measureRegionPath(token, region, movement) {
  const path = [
    ...(movement.history?.recorded.waypoints ?? []),
    ...(movement.history?.unrecorded.waypoints ?? []),
    movement.origin
  ];
  const segments = [];
  let previous = movement.origin;
  for (const next of movement.passed.waypoints) {
    if (!CONFIG.Token.movement.actions[next.action]?.teleport) {
      for (const segment of token.segmentizeRegionMovementPath(region, [previous, next])) {
        const {from, to, action} = segment;
        path.push({...from, action}, {...to, action});
        const [start, end] = intervalInside(token, region, segment);
        segments.push({index: path.length - 1, start, end, from: from.elevation, to: to.elevation});
      }
    }
    path.push(next);
    previous = next;
  }
  if (!segments.length) return [];
  const measured = token.measureMovementPath(path).waypoints;
  return segments.map(({index, ...segment}) => ({...segment, distance: measured[index].backward.distance}));
}

// Both the region boundary and the elevation limits clip the same movement segment.
export function distanceInElevation(segments, minElevation = null, maxElevation = null) {
  const low = minElevation ?? -Infinity;
  const high = maxElevation ?? Infinity;
  let distance = 0;
  for (const segment of segments) {
    let {start, end, from, to} = segment;
    if (from === to) {
      if (from < low || from > high) continue;
    } else {
      const tLow = (low - from) / (to - from);
      const tHigh = (high - from) / (to - from);
      start = Math.max(start, Math.min(tLow, tHigh));
      end = Math.min(end, Math.max(tLow, tHigh));
    }
    if (end > start) distance += segment.distance * (end - start);
  }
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
