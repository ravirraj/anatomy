import assert from "node:assert/strict";
import { test } from "node:test";
import { createRefreshFlight } from "../lib/pipeline/refresh-flight.ts";

test("slow server refresh coalesces timer ticks and completion notifications until commit", () => {
  const flight = createRefreshFlight();
  let requests = 0;
  const refresh = () => { requests++; };
  assert.equal(flight.start(refresh), true);
  for (let elapsed = 5; elapsed <= 60; elapsed += 5) assert.equal(flight.start(refresh), false);
  assert.equal(flight.start(refresh), false); // Realtime completion during the pending render.
  assert.equal(requests, 1);
  flight.settled();
  assert.equal(flight.start(refresh), true);
  assert.equal(requests, 2);
});
test("synchronous refresh failure releases the guard for recovery", () => {
  const flight = createRefreshFlight();
  assert.throws(() => flight.start(() => { throw Error("navigation failed"); }), /navigation failed/);
  assert.equal(flight.start(() => {}), true);
  assert.equal(flight.start(() => {}), false);
});
