/**
 * Where the relay keeps its rooms.
 *
 * On a laptop (`npm run dev` / `npm run lan`) that is this process's memory. On a serverless host
 * such as Vercel, requests can land on different instances, so rooms live in Upstash Redis instead.
 * Redis is used whenever its REST URL and token are set in the environment.
 */

export class RelayError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

export const ROOM_TTL_SECONDS = 6 * 60 * 60;
const MAX_ATTEMPTS = 20;

/** `fn` gets the current room (or null) and returns a result, plus the room if it changed. */
export type Change<R, T> = (room: R | null) => { result: T; save?: R };

// ---------------------------------------------------------------------------------------------
// Memory

type Entry = { data: string; expiresAt: number };

// Survive dev-server hot reloads.
const globalStore = globalThis as unknown as { __relayRooms?: Map<string, Entry> };
const memory: Map<string, Entry> = (globalStore.__relayRooms ??= new Map());

function inMemory<R, T>(code: string, fn: Change<R, T>): T {
  const now = Date.now();
  for (const [key, entry] of memory) if (entry.expiresAt <= now) memory.delete(key);
  const entry = memory.get(code);
  const { result, save } = fn(entry ? (JSON.parse(entry.data) as R) : null);
  if (save) memory.set(code, { data: JSON.stringify(save), expiresAt: now + ROOM_TTL_SECONDS * 1000 });
  return result;
}

// ---------------------------------------------------------------------------------------------
// Upstash Redis

/** Write only if nobody else has written since we read (the version is unchanged). */
const SAVE_IF_UNCHANGED = `
if (redis.call('HGET', KEYS[1], 'v') or '0') ~= ARGV[1] then return 0 end
redis.call('HSET', KEYS[1], 'v', ARGV[1] + 1, 'data', ARGV[2])
redis.call('EXPIRE', KEYS[1], ARGV[3])
return 1
`;

type Redis = { url: string; token: string };

/** Vercel's Upstash integration sets the KV_* names; Upstash's own console shows the UPSTASH_* ones. */
function redisConfig(): Redis | null {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  return url && token ? { url, token } : null;
}

async function command<T>({ url, token }: Redis, args: (string | number)[]): Promise<T> {
  let body: { result?: T; error?: string };
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(args),
      cache: "no-store"
    });
    body = await response.json();
    if (!response.ok || body.error) throw new Error(body.error ?? `HTTP ${response.status}`);
  } catch (error) {
    console.error("Redis request failed:", error);
    throw new RelayError("The server couldn't reach its database.", 502);
  }
  return body.result as T;
}

async function inRedis<R, T>(redis: Redis, code: string, fn: Change<R, T>): Promise<T> {
  const key = `cim:room:${code}`;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const [version, data] = await command<[string | null, string | null]>(redis, ["HMGET", key, "v", "data"]);
    const { result, save } = fn(data ? (JSON.parse(data) as R) : null);
    if (!save) return result;
    const saved = await command<number>(redis, [
      "EVAL", SAVE_IF_UNCHANGED, 1, key, version ?? "0", JSON.stringify(save), ROOM_TTL_SECONDS
    ]);
    if (saved === 1) return result;
    // Another request changed the room first: wait a moment, then redo the change on the new copy.
    await new Promise((resolve) => setTimeout(resolve, Math.random() * 20 * (attempt + 1)));
  }
  throw new RelayError("The server is busy. Try again.", 503);
}

/** Read a room, apply `fn`, and store the result as one atomic step. `fn` may run more than once. */
export async function transact<R, T>(code: string, fn: Change<R, T>): Promise<T> {
  const redis = redisConfig();
  if (redis) return inRedis(redis, code, fn);
  if (process.env.VERCEL) {
    throw new RelayError("Two Devices needs a Redis database on Vercel. Connect Upstash Redis to this project and redeploy.", 500);
  }
  return inMemory(code, fn);
}
