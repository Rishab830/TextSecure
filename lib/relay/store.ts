import type { WireEnvelope, WireFetchedBundle, WireStoredBundle } from "@/lib/protocol/wire";

/**
 * In-memory relay for Two-Device mode. It plays the untrusted server: it stores public prekey
 * bundles and forwards ciphertext. It never sees a private key or a plaintext. Everything is lost
 * when the dev server restarts, which is fine for a demo.
 */

export type Role = "alice" | "bob";
export const ROLES: Role[] = ["alice", "bob"];

export type ServerLogEntry = { seq: number; at: number; text: string; detail?: string };

type Member = { deviceId: string; lastSeen: number; fingerprint: string };

type Room = {
  code: string;
  createdAt: number;
  touchedAt: number;
  bundles: Map<Role, WireStoredBundle>;
  members: Map<Role, Member>;
  messages: { seq: number; to: Role; envelope: WireEnvelope }[];
  log: ServerLogEntry[];
  nextSeq: number;
};

const ROOM_TTL_MS = 6 * 60 * 60 * 1000;
const ONLINE_MS = 6000;

// Survive dev-server hot reloads.
const globalStore = globalThis as unknown as { __relayRooms?: Map<string, Room> };
const rooms: Map<string, Room> = (globalStore.__relayRooms ??= new Map());

export class RelayError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

export function normaliseCode(code: unknown): string {
  const value = String(code ?? "").trim().toUpperCase();
  if (!/^[A-Z0-9]{4,8}$/.test(value)) throw new RelayError("Room code should be 4 to 8 letters or digits.");
  return value;
}

export function normaliseRole(role: unknown): Role {
  if (role === "alice" || role === "bob") return role;
  throw new RelayError("Role must be alice or bob.");
}

function sweep(now: number) {
  for (const [code, room] of rooms) if (now - room.touchedAt > ROOM_TTL_MS) rooms.delete(code);
}

function room(code: string, create = false): Room {
  const now = Date.now();
  sweep(now);
  let found = rooms.get(code);
  if (!found && create) {
    found = { code, createdAt: now, touchedAt: now, bundles: new Map(), members: new Map(), messages: [], log: [], nextSeq: 1 };
    rooms.set(code, found);
  }
  if (!found) throw new RelayError("No chat with that code. Check the code, or start a new chat.", 404);
  found.touchedAt = now;
  return found;
}

function note(target: Room, text: string, detail?: string) {
  target.log.push({ seq: target.nextSeq++, at: Date.now(), text, detail });
  if (target.log.length > 60) target.log.splice(0, target.log.length - 60);
}

const NAME: Record<Role, string> = { alice: "Alice", bob: "Bob" };
const base64Length = (value: string) => Math.floor((value.length * 3) / 4) - (value.endsWith("==") ? 2 : value.endsWith("=") ? 1 : 0);
const short = (value: string, head = 14) => (value.length > head + 6 ? `${value.slice(0, head)}…${value.slice(-6)}` : value);

/** A device joins (or rejoins after a refresh) and uploads its public prekey bundle. */
export function publish(code: string, role: Role, deviceId: string, fingerprint: string, bundle: WireStoredBundle) {
  const target = room(code, true);
  const previous = target.members.get(role);
  target.members.set(role, { deviceId, lastSeen: Date.now(), fingerprint });
  target.bundles.set(role, { ...bundle, owner: role });
  // Messages queued for the old device can never be read by the new one.
  if (previous && previous.deviceId !== deviceId) target.messages = target.messages.filter((m) => m.to !== role);
  note(
    target,
    previous && previous.deviceId !== deviceId
      ? `${NAME[role]} came back on a new device and uploaded NEW public keys`
      : `${NAME[role]} uploaded public keys: identity key, signed prekey, ${bundle.oneTimePreKeys.length} one-time prekeys`,
    `identity fingerprint ${fingerprint}`
  );
}

/** Hands out the peer's bundle with ONE one-time prekey, which is then removed from the server. */
export function fetchBundle(code: string, role: Role, user: Role): WireFetchedBundle {
  const target = room(code);
  const stored = target.bundles.get(user);
  if (!stored) throw new RelayError(`${NAME[user]} hasn't opened the chat yet, so the server has no keys for them.`, 409);
  const oneTimePreKey = stored.oneTimePreKeys.shift() ?? null;
  note(
    target,
    `${NAME[role]} asked for ${NAME[user]}'s keys; server handed out ${oneTimePreKey ? `one-time prekey #${oneTimePreKey.id} and deleted its copy` : "no one-time prekey (none left)"}`,
    `${stored.oneTimePreKeys.length} one-time prekeys left for ${NAME[user]}`
  );
  return { owner: stored.owner, identity: stored.identity, signedPreKey: stored.signedPreKey, oneTimePreKey };
}

export function post(code: string, role: Role, envelope: WireEnvelope) {
  const target = room(code);
  const to: Role = role === "alice" ? "bob" : "alice";
  const seq = target.nextSeq++;
  target.messages.push({ seq, to, envelope: { ...envelope, from: role, to } });
  note(
    target,
    `Forwarded a ${base64Length(envelope.ciphertext)}-byte locked message from ${NAME[role]} to ${NAME[to]}${envelope.preKey ? " (with key-setup info attached)" : ""}`,
    short(envelope.ciphertext, 28)
  );
  return seq;
}

export type PollResult = {
  room: string;
  you: { replaced: boolean };
  peer: { joined: boolean; online: boolean; deviceId: string | null; oneTimePreKeysLeft: number };
  messages: { seq: number; envelope: WireEnvelope }[];
  serverLog: ServerLogEntry[];
};

/** Called about once a second by each device: returns new mail and who is online. */
export function poll(code: string, role: Role, deviceId: string, after: number): PollResult {
  const target = room(code);
  const now = Date.now();
  const me = target.members.get(role);
  const replaced = Boolean(me && me.deviceId !== deviceId);
  if (me && !replaced) me.lastSeen = now;
  const peerRole: Role = role === "alice" ? "bob" : "alice";
  const peer = target.members.get(peerRole);
  const messages = replaced
    ? []
    : target.messages.filter((m) => m.to === role && m.seq > after).map(({ seq, envelope }) => ({ seq, envelope }));
  // Delivered mail is dropped from the server, as a real relay would.
  if (!replaced && after > 0) target.messages = target.messages.filter((m) => !(m.to === role && m.seq <= after));
  return {
    room: target.code,
    you: { replaced },
    peer: {
      joined: Boolean(peer),
      online: Boolean(peer && now - peer.lastSeen < ONLINE_MS),
      deviceId: peer?.deviceId ?? null,
      oneTimePreKeysLeft: target.bundles.get(peerRole)?.oneTimePreKeys.length ?? 0
    },
    messages,
    serverLog: target.log.slice(-25)
  };
}

export function roleStatus(code: string): Record<Role, boolean> {
  const target = rooms.get(code);
  const now = Date.now();
  return {
    alice: Boolean(target?.members.get("alice") && now - target.members.get("alice")!.lastSeen < ONLINE_MS),
    bob: Boolean(target?.members.get("bob") && now - target.members.get("bob")!.lastSeen < ONLINE_MS)
  };
}
