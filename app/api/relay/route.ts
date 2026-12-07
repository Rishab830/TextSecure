import type { NextRequest } from "next/server";
import {
  RelayError,
  fetchBundle,
  normaliseCode,
  normaliseRole,
  poll,
  post,
  publish,
  roleStatus
} from "@/lib/relay/store";

function fail(error: unknown) {
  if (error instanceof RelayError) return Response.json({ error: error.message }, { status: error.status });
  console.error(error);
  return Response.json({ error: "Relay error." }, { status: 500 });
}

/** GET ?room=CODE&role=alice&device=ID&after=N → new mail, presence, server log. GET ?room=CODE → which roles are online. */
export async function GET(request: NextRequest) {
  try {
    const params = request.nextUrl.searchParams;
    const code = normaliseCode(params.get("room"));
    if (!params.get("role")) return Response.json({ online: await roleStatus(code) });
    const role = normaliseRole(params.get("role"));
    const deviceId = String(params.get("device") ?? "");
    const after = Number(params.get("after") ?? 0) || 0;
    return Response.json(await poll(code, role, deviceId, after));
  } catch (error) {
    return fail(error);
  }
}

/** POST { action: "publish" | "fetch" | "send", room, role, ... } */
export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const code = normaliseCode(body.room);
    const role = normaliseRole(body.role);
    switch (body.action) {
      case "publish":
        await publish(code, role, String(body.device ?? ""), String(body.fingerprint ?? ""), body.bundle);
        return Response.json({ ok: true });
      case "fetch":
        return Response.json({ bundle: await fetchBundle(code, role, normaliseRole(body.user)) });
      case "send":
        return Response.json({ seq: await post(code, role, body.envelope) });
      default:
        throw new RelayError("Unknown action.");
    }
  } catch (error) {
    return fail(error);
  }
}
