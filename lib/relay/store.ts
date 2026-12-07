import type { WireEnvelope, WireFetchedBundle, WireStoredBundle } from "@/lib/protocol/wire";
import { RelayError, transact } from "./storage";

export { RelayError };

/**
 * Relay for Two-Device mode. It plays the untrusted server: it stores public prekey bundles and
 * forwards ciphertext. It never sees a private key or a plaintext. Where the rooms are kept
 * (memory or Redis) is decided in ./storage.
 */

export type Role = "alice" | "bob";
export const ROLES: Role[] = ["alice", "bob"];

export type ServerLogEntry = { seq: number; at: number; text: string; detail?: string };

type Member = { deviceId: string; lastSeen: number; fingerprint: string };

/** Plain objects only: a room is stored as JSON. */
type Room = {
  code: string;
  bundles: Partial<Record<Role, WireStoredBundle>>;
  members: Partial<Record<Role, Member>>;
  messages: { seq: number; to: Role; envelope: WireEnvelope }[];
  log: ServerLogEntry[];
  nextSeq: number;
};

const ONLINE_MS = 6000;
/** Polls arrive every second; saving "last seen" less often halves the database writes. */
const HEARTBEAT_MS = 2000;

export function normaliseCode(code: unknown): string {
  const value = String(code ?? "").trim().toUpperCase();
  if (!/^[A-Z0-9]{4,8}$/.test(value)) throw new RelayError("Room code should be 4 to 8 letters or digits.");
  return value;
}

export function normaliseRole(role: unknown): Role {
  if (role === "alice" || role === "bob") return role;
  throw new RelayError("Role must be alice or bob.");
}

const emptyRoom = (code: string): Room => ({ code, bundles: {}, members: {}, messages: [], log: [], nextSeq: 1 });

function existing(room: Room | null): Room {
  if (!room) throw new RelayError("No chat with that code. Check the code, or start a new chat.", 404);
  return room;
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
  return transact<Room, void>(code, (stored) => {
    const target = stored ?? emptyRoom(code);
    const previous = target.members[role];
    target.members[role] = { deviceId, lastSeen: Date.now(), fingerprint };
    target.bundles[role] = { ...bundle, owner: role };
    // Messages queued for the old device can never be read by the new one.
    if (previous && previous.deviceId !== deviceId) target.messages = target.messages.filter((m) => m.to !== role);
    note(
      target,
      previous && previous.deviceId !== deviceId
        ? `${NAME[role]} came back on a new device and uploaded NEW public keys`
        : `${NAME[role]} uploaded public keys: identity key, signed prekey, ${bundle.oneTimePreKeys.length} one-time prekeys`,
      `identity fingerprint ${fingerprint}`
    );
    return { result: undefined, save: target };
  });
}

/** Hands out the peer's bundle with ONE one-time prekey, which is then removed from the server. */
export function fetchBundle(code: string, role: Role, user: Role): Promise<WireFetchedBundle> {
  return transact<Room, WireFetchedBundle>(code, (found) => {
    const target = existing(found);
    const stored = target.bundles[user];
    if (!stored) throw new RelayError(`${NAME[user]} hasn't opened the chat yet, so the server has no keys for them.`, 409);
    const oneTimePreKey = stored.oneTimePreKeys.shift() ?? null;
    note(
      target,
      `${NAME[role]} asked for ${NAME[user]}'s keys; server handed out ${oneTimePreKey ? `one-time prekey #${oneTimePreKey.id} and deleted its copy` : "no one-time prekey (none left)"}`,
      `${stored.oneTimePreKeys.length} one-time prekeys left for ${NAME[user]}`
    );
    return {
      result: { owner: stored.owner, identity: stored.identity, signedPreKey: stored.signedPreKey, oneTimePreKey },
      save: target
    };
  });
}

export function post(code: string, role: Role, envelope: WireEnvelope): Promise<number> {
  return transact<Room, number>(code, (found) => {
    const target = existing(found);
    const to: Role = role === "alice" ? "bob" : "alice";
    const seq = target.nextSeq++;
    target.messages.push({ seq, to, envelope: { ...envelope, from: role, to } });
    note(
      target,
      `Forwarded a ${base64Length(envelope.ciphertext)}-byte locked message from ${NAME[role]} to ${NAME[to]}${envelope.preKey ? " (with key-setup info attached)" : ""}`,
      short(envelope.ciphertext, 28)
    );
    return { result: seq, save: target };
  });
}

export type PollResult = {
  room: string;
  you: { replaced: boolean };
  peer: { joined: boolean; online: boolean; deviceId: string | null; oneTimePreKeysLeft: number };
  messages: { seq: number; envelope: WireEnvelope }[];
  serverLog: ServerLogEntry[];
};

/** Called about once a second by each device: returns new mail and who is online. */
export function poll(code: string, role: Role, deviceId: string, after: number): Promise<PollResult> {
  return transact<Room, PollResult>(code, (found) => {
    const target = existing(found);
    const now = Date.now();
    let changed = false;
    const me = target.members[role];
    const replaced = Boolean(me && me.deviceId !== deviceId);
    if (me && !replaced && now - me.lastSeen >= HEARTBEAT_MS) {
      me.lastSeen = now;
      changed = true;
    }
    const peerRole: Role = role === "alice" ? "bob" : "alice";
    const peer = target.members[peerRole];
    const messages = replaced
      ? []
      : target.messages.filter((m) => m.to === role && m.seq > after).map(({ seq, envelope }) => ({ seq, envelope }));
    // Delivered mail is dropped from the server, as a real relay would.
    if (!replaced && after > 0) {
      const waiting = target.messages.filter((m) => !(m.to === role && m.seq <= after));
      if (waiting.length !== target.messages.length) {
        target.messages = waiting;
        changed = true;
      }
    }
    return {
      result: {
        room: target.code,
        you: { replaced },
        peer: {
          joined: Boolean(peer),
          online: Boolean(peer && now - peer.lastSeen < ONLINE_MS),
          deviceId: peer?.deviceId ?? null,
          oneTimePreKeysLeft: target.bundles[peerRole]?.oneTimePreKeys.length ?? 0
        },
        messages,
        serverLog: target.log.slice(-25)
      },
      save: changed ? target : undefined
    };
  });
}

export function roleStatus(code: string): Promise<Record<Role, boolean>> {
  return transact<Room, Record<Role, boolean>>(code, (target) => {
    const now = Date.now();
    const online = (role: Role) => {
      const member = target?.members[role];
      return Boolean(member && now - member.lastSeen < ONLINE_MS);
    };
    return { result: { alice: online("alice"), bob: online("bob") } };
  });
}
