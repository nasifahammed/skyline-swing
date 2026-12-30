/** Road rules shared by the painted lines, the traffic and the street furniture. */
export const LANE = 3.4;
export const PARK_LANE = 2.6;

/** Offset of lane k (0 = next to the centre line) from the middle of the road. */
export const laneOffset = (k) => 0.3 + (k + 0.5) * LANE;
export const parkOffset = (w) => w / 2 - PARK_LANE / 2;

/** Signal timing. Phase 0: avenues move, 1: streets move. */
const GREEN = [15, 11], AMBER = 3, CLEAR = 1.5;
const CYCLE = GREEN[0] + GREEN[1] + 2 * (AMBER + CLEAR);

/** @returns 0 red, 1 amber, 2 green for one direction at intersection (i, j). */
export function signalState(i, j, avenue, time) {
  // Offsets run up each avenue so that greens travel with the traffic.
  let t = (time + 200 - j * 5.5 + i * 7) % CYCLE;
  const start = avenue ? 0 : GREEN[0] + AMBER + CLEAR, len = avenue ? GREEN[0] : GREEN[1];
  t = (t - start + CYCLE) % CYCLE;
  return t < len ? 2 : t < len + AMBER ? 1 : 0;
}
