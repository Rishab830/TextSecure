import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { BundleSource, Device, KeyChangedError } from "../lib/protocol/device";
import { bundleToWire, envelopeFromWire, envelopeToWire, fetchedBundleFromWire } from "../lib/protocol/wire";
import { Role, fetchBundle, poll, post, publish } from "../lib/relay/store";

/** Two devices that only talk through the relay store and JSON, as the Two Devices screen does. */
async function joinRoom(room: string) {
  const make = async (role: Role) => {
    const device = await Device.create(role, role === "alice" ? "Alice" : "Bob");
    const deviceId = `${role}-${Math.random()}`;
    await publish(room, role, deviceId, device.identity.fingerprint, JSON.parse(JSON.stringify(bundleToWire(device.exportBundle()))));
    const source: BundleSource = { fetch: async (user) => fetchedBundleFromWire(JSON.parse(JSON.stringify(await fetchBundle(room, role, user as Role)))) };
    return { device, deviceId, source, after: 0 };
  };
  return { alice: await make("alice"), bob: await make("bob") };
}

type Side = Awaited<ReturnType<typeof joinRoom>>["alice"];

async function sendVia(room: string, from: Role, side: Side, text: string) {
  const to: Role = from === "alice" ? "bob" : "alice";
  const envelope = await side.device.send(side.source, to, text);
  const wire = JSON.parse(JSON.stringify(envelopeToWire(envelope)));
  assert.equal("plaintextBytes" in wire, false, "plaintext length must not reach the relay");
  await post(room, from, wire);
}

async function receiveVia(room: string, role: Role, side: Side) {
  const result = await poll(room, role, side.deviceId, side.after);
  const texts: string[] = [];
  for (const { seq, envelope } of result.messages) {
    texts.push((await side.device.receive(envelopeFromWire(envelope, role))).plaintext);
    side.after = seq;
  }
  return texts;
}

describe("two-device relay", () => {
  test("a conversation works end to end through JSON and the relay", async () => {
    const room = "TEST1";
    const { alice, bob } = await joinRoom(room);
    await sendVia(room, "alice", alice, "hello bob");
    assert.deepEqual(await receiveVia(room, "bob", bob), ["hello bob"]);
    await sendVia(room, "bob", bob, "hi alice");
    await sendVia(room, "bob", bob, "second");
    assert.deepEqual(await receiveVia(room, "alice", alice), ["hi alice", "second"]);
    await sendVia(room, "alice", alice, "third");
    assert.deepEqual(await receiveVia(room, "bob", bob), ["third"]);
    assert.equal(alice.device.sessions.get("bob")!.ratchet.dhRatchetSteps > 0, true);
  });

  test("the relay log never contains plaintext", async () => {
    const room = "TEST2";
    const { alice, bob } = await joinRoom(room);
    await sendVia(room, "alice", alice, "TOP SECRET PLAN");
    const log = JSON.stringify(await poll(room, "bob", bob.deviceId, 0));
    assert.equal(log.includes("TOP SECRET PLAN"), false);
  });

  test("a reloaded peer is flagged as a key change, and the old tab is marked replaced", async () => {
    const room = "TEST3";
    const { alice, bob } = await joinRoom(room);
    await sendVia(room, "alice", alice, "before");
    await receiveVia(room, "bob", bob);

    const newBob = await Device.create("bob", "Bob");
    await publish(room, "bob", "bob-new", newBob.identity.fingerprint, bundleToWire(newBob.exportBundle()));
    assert.equal((await poll(room, "bob", bob.deviceId, 0)).you.replaced, true);

    alice.device.dropSession("bob");
    await assert.rejects(alice.device.send(alice.source, "bob", "after"), KeyChangedError);
  });

  test("one-time prekeys are handed out once each", async () => {
    const room = "TEST4";
    const { alice } = await joinRoom(room);
    const first = await fetchBundle(room, "alice", "bob");
    const second = await fetchBundle(room, "alice", "bob");
    assert.notEqual(first.oneTimePreKey?.id, second.oneTimePreKey?.id);
    void alice;
  });

  test("simultaneous requests don't lose messages or reuse a one-time prekey", async () => {
    const room = "TEST5";
    const { alice, bob } = await joinRoom(room);
    const fetched = await Promise.all([1, 2, 3, 4].map(() => fetchBundle(room, "alice", "bob")));
    assert.equal(new Set(fetched.map((bundle) => bundle.oneTimePreKey?.id)).size, 4);
    const envelope = envelopeToWire(await alice.device.send(alice.source, "bob", "x"));
    await Promise.all([1, 2, 3, 4, 5].map(() => post(room, "alice", envelope)));
    assert.equal((await poll(room, "bob", bob.deviceId, 0)).messages.length, 5);
  });
});
