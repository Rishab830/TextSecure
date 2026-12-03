"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Binary, Copy, Hourglass, Lock, Radio, Send, Server, ShieldCheck, Smartphone, TriangleAlert, Wifi } from "lucide-react";
import { BundleSource, Device, KeyChangedError } from "@/lib/protocol/device";
import { safetyNumber } from "@/lib/protocol/identity";
import { base64ToBytes, preview, previewBytes } from "@/lib/protocol/primitives";
import { WireEnvelope, WireFetchedBundle, bundleToWire, envelopeFromWire, envelopeToWire, fetchedBundleFromWire } from "@/lib/protocol/wire";
import type { PollResult, Role, ServerLogEntry } from "@/lib/relay/store";
import { Hint, PLAIN, Steps, Story, StoryBox, narrateKeyChanged, narrateReceive, narrateRejected, narrateSend } from "./explain";
import { Badge, ConsoleLayout, Metric, PanelTitle } from "./ui";

const NAMES: Record<Role, string> = { alice: "Alice", bob: "Bob" };
const otherRole = (role: Role): Role => (role === "alice" ? "bob" : "alice");
const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

type Item = {
  id: string;
  dir: "out" | "in";
  text: string;
  status: "held" | "sent" | "received" | "failed";
  wire?: WireEnvelope;
  plainBytes: number;
  note?: string;
};

type Peer = PollResult["peer"];

async function relay<T>(body: Record<string, unknown>): Promise<T> {
  const response = await fetch("/api/relay", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error ?? `Server error ${response.status}`);
  return data as T;
}

function newCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(4));
  return Array.from(bytes, (b) => CODE_CHARS[b % CODE_CHARS.length]).join("");
}

export default function TwoDeviceMode({ onBack, initialRoom, initialRole }: { onBack: () => void; initialRoom?: string; initialRole?: Role }) {
  const [joined, setJoined] = useState<{ room: string; role: Role } | null>(null);
  const leave = useCallback(() => {
    setJoined(null);
    window.history.replaceState(null, "", window.location.pathname);
  }, []);

  if (!joined) {
    return <Lobby onBack={onBack} initialRoom={initialRoom} initialRole={initialRole} onJoin={(room, role) => setJoined({ room, role })} />;
  }
  return <Chat key={`${joined.room}-${joined.role}`} room={joined.room} role={joined.role} onBack={leave} />;
}

function Lobby({
  onBack,
  onJoin,
  initialRoom,
  initialRole
}: {
  onBack: () => void;
  onJoin: (room: string, role: Role) => void;
  initialRoom?: string;
  initialRole?: Role;
}) {
  const [code, setCode] = useState(initialRoom ?? "");
  const [secure, setSecure] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setSecure(window.isSecureContext && Boolean(globalThis.crypto?.subtle));
  }, []);

  useEffect(() => {
    if (secure && initialRoom && initialRole) onJoin(initialRoom.toUpperCase(), initialRole);
  }, [secure, initialRoom, initialRole, onJoin]);

  async function join(role: Role) {
    const room = code.trim().toUpperCase();
    if (!/^[A-Z0-9]{4,8}$/.test(room)) {
      setError("Type the 4-letter code shown on the other device.");
      return;
    }
    try {
      const response = await fetch(`/api/relay?room=${room}`);
      if (response.status === 404) {
        setError(`No chat called ${room}. Check the code on the other device.`);
        return;
      }
    } catch {
      setError("Can't reach the server from this device.");
      return;
    }
    onJoin(room, role);
  }

  return (
    <ConsoleLayout title="Two Devices" subtitle="// real chat between two screens" onBack={onBack} onReset={() => setCode("")}>
      <section className="lobby">
        <div className="panel">
          <PanelTitle icon={<Wifi size={16} />} title="How it works" />
          <Steps
            items={[
              <>Open this page on <b>two devices on the same Wi-Fi</b> (two laptops, or a laptop and a phone).</>,
              <>On the first device, press <b>Start a new chat</b>. You become Alice and get a short code.</>,
              <>On the second device, type that code and press <b>Join as Bob</b>.</>,
              <>Alice sends the first message. Each device makes its own keys; the server in the middle only ever sees scrambled data.</>
            ]}
          />
          {!secure && (
            <div className="notice bad">
              <TriangleAlert size={15} />
              <span>
                This page was opened over plain http from another device, so the browser has switched off its encryption
                tools. On the computer running the app, start it with <code>npm run lan</code> and open the
                <code> https://</code> address it prints.
              </span>
            </div>
          )}
        </div>

        <div className="panel lobby-actions">
          <PanelTitle icon={<Smartphone size={16} />} title="Device 1: start" />
          <button className="terminal-button primary" type="button" disabled={!secure} onClick={() => onJoin(newCode(), "alice")}>
            <Radio size={18} /> Start a new chat (you are Alice)
          </button>

          <PanelTitle icon={<Smartphone size={16} />} title="Device 2: join" />
          <form
            className="composer"
            onSubmit={(event) => {
              event.preventDefault();
              void join("bob");
            }}
          >
            <input
              value={code}
              onChange={(event) => {
                setCode(event.target.value.toUpperCase());
                setError(null);
              }}
              placeholder="code, e.g. K7QF"
              aria-label="Chat code"
              autoCapitalize="characters"
              autoComplete="off"
              maxLength={8}
            />
            <button className="terminal-button secondary compact" type="submit" disabled={!secure}>
              Join as Bob
            </button>
          </form>
          {error && <p className="bad-text small">{error}</p>}
          <Hint>Reloading the page gives that device brand-new keys, just like reinstalling the app. The other side will get a key-change warning.</Hint>
        </div>
      </section>
    </ConsoleLayout>
  );
}

function Chat({ room, role, onBack }: { room: string; role: Role; onBack: () => void }) {
  const peerRole = otherRole(role);
  const me = NAMES[role];
  const them = NAMES[peerRole];

  const device = useRef<Device | null>(null);
  const deviceId = useRef("");
  const after = useRef(0);
  const knownPeerDevice = useRef<string | null>(null);
  const lock = useRef<Promise<unknown>>(Promise.resolve());

  const [, setVersion] = useState(0);
  const refresh = useCallback(() => setVersion((v) => v + 1), []);
  const [ready, setReady] = useState(false);
  const [fatal, setFatal] = useState<string | null>(null);
  const [replaced, setReplaced] = useState(false);
  const [offline, setOffline] = useState(false);
  const [peer, setPeer] = useState<Peer>({ joined: false, online: false, deviceId: null, oneTimePreKeysLeft: 0 });
  const [serverLog, setServerLog] = useState<ServerLogEntry[]>([]);
  const [items, setItems] = useState<Item[]>([]);
  const [story, setStory] = useState<Story | null>(null);
  const [draft, setDraft] = useState(role === "alice" ? "Hi Bob, can you read this?" : "Yes! Only you and I can read this.");
  const [hold, setHold] = useState(false);
  const [padded, setPadded] = useState(true);
  const [sending, setSending] = useState(false);
  const [number, setNumber] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  /** Device operations must never interleave (send and receive both change the session). */
  const exclusive = useCallback(<T,>(task: () => Promise<T>): Promise<T> => {
    const run = lock.current.then(task, task);
    lock.current = run.catch(() => undefined);
    return run;
  }, []);

  const source: BundleSource = {
    fetch: async (user) => {
      const { bundle } = await relay<{ bundle: WireFetchedBundle }>({ action: "fetch", room, role, user });
      return fetchedBundleFromWire(bundle);
    }
  };

  // Make this device's keys and upload the public half.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const created = await Device.create(role, me);
        if (cancelled) return;
        deviceId.current = crypto.randomUUID();
        device.current = created;
        await relay({
          action: "publish",
          room,
          role,
          device: deviceId.current,
          fingerprint: created.identity.fingerprint,
          bundle: bundleToWire(created.exportBundle())
        });
        setReady(true);
        window.history.replaceState(null, "", `?room=${room}&as=${role}`);
        setStory({
          title: `${me}'s device made its keys and uploaded the public half`,
          what: `This device just created a long-term identity key, a signed prekey and 5 one-time prekeys. Only the PUBLIC parts went to the server; the private parts never leave this device.`,
          why: `That's what lets ${them} start a secure chat with ${me} even while ${me} is offline.`,
          next:
            role === "alice"
              ? `Open this page on the other device, enter code ${room}, and join as Bob.`
              : `Wait for Alice's first message. ${me} can reply once it arrives.`
        });
      } catch (error) {
        setFatal((error as Error).message);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [room, role, me, them]);

  const receive = useCallback(
    async (seq: number, wire: WireEnvelope) => {
      const current = device.current!;
      const envelope = envelopeFromWire(wire, role);
      try {
        const result = await current.receive(envelope);
        const plainBytes = new TextEncoder().encode(result.plaintext).byteLength;
        const notes = [
          result.newSession && "set up the shared secret from the attached info",
          !result.newSession && result.ratcheted && "both sides moved to a fresh secret",
          result.usedSkippedKey && "late message: used a saved key, then deleted it"
        ].filter(Boolean) as string[];
        setItems((list) => [...list, { id: wire.id, dir: "in", text: result.plaintext, status: "received", wire, plainBytes, note: notes.join(" · ") }]);
        setStory(narrateReceive({ from: them, to: me, newSession: result.newSession, ratcheted: result.ratcheted, usedSkippedKey: result.usedSkippedKey }));
      } catch (error) {
        setItems((list) => [...list, { id: wire.id, dir: "in", text: (error as Error).message, status: "failed", wire, plainBytes: 0 }]);
        setStory(narrateRejected(me, (error as Error).message));
      }
      after.current = Math.max(after.current, seq);
    },
    [role, me, them]
  );

  // Check the server for new mail about once a second.
  useEffect(() => {
    if (!ready) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      try {
        const response = await fetch(`/api/relay?room=${room}&role=${role}&device=${deviceId.current}&after=${after.current}`, { cache: "no-store" });
        const data = (await response.json()) as PollResult & { error?: string };
        if (!response.ok) throw new Error(data.error);
        setOffline(false);
        if (data.you.replaced) {
          setReplaced(true);
          return;
        }
        if (knownPeerDevice.current && data.peer.deviceId && data.peer.deviceId !== knownPeerDevice.current) {
          await exclusive(async () => device.current!.dropSession(peerRole));
          setStory({
            title: `${them} came back with brand-new keys`,
            what: `${them}'s page was reloaded, which is like reinstalling the app: new identity key, old session gone. ${me}'s app dropped the old session.`,
            why: `From the outside this looks exactly like someone swapping keys in the middle. That's why the next message will stop and ask.`,
            next: `Send a message. You'll get a key-change warning; compare safety numbers, then accept.`,
            tone: "warn"
          });
        }
        if (data.peer.deviceId) knownPeerDevice.current = data.peer.deviceId;
        setPeer(data.peer);
        setServerLog(data.serverLog);
        for (const { seq, envelope } of data.messages) await exclusive(() => receive(seq, envelope));
        refresh();
      } catch {
        setOffline(true);
      }
      if (!stopped) timer = setTimeout(tick, 1000);
    };
    void tick();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [ready, room, role, peerRole, me, them, exclusive, receive, refresh]);

  const contact = device.current?.contacts.get(peerRole);
  useEffect(() => {
    const current = device.current;
    if (!current || !contact) {
      setNumber(null);
      return;
    }
    void safetyNumber(current.identity.fingerprintBytes, contact.fingerprintBytes).then(setNumber);
  }, [contact, contact?.fingerprint]);

  async function deliver(item: Item) {
    if (!item.wire) return;
    try {
      await relay({ action: "send", room, role, envelope: item.wire });
      setItems((list) => list.map((x) => (x.id === item.id ? { ...x, status: "sent" } : x)));
      setStory({
        title: `${me} released a held message`,
        what: `It was locked earlier, before the messages after it. ${them}'s app should still unlock it with a key it saved when the newer messages arrived.`,
        next: `Look at ${them}'s screen.`
      });
    } catch (error) {
      setStory({ title: "Couldn't send", what: (error as Error).message, tone: "bad" });
    }
  }

  async function send() {
    const current = device.current;
    const text = draft.trim();
    if (!current || !text || sending) return;
    setSending(true);
    try {
      await exclusive(async () => {
        const hadSession = current.sessions.has(peerRole);
        const envelope = await current.send(source, peerRole, text, { padded });
        const wire = envelopeToWire(envelope);
        const item: Item = { id: envelope.id, dir: "out", text, status: hold ? "held" : "sent", wire, plainBytes: envelope.plaintextBytes };
        if (!hold) await relay({ action: "send", room, role, envelope: wire });
        setItems((list) => [...list, item]);
        setStory(
          narrateSend({
            from: me,
            to: them,
            newSession: !hadSession,
            carriesSetup: hadSession && Boolean(envelope.preKey),
            oneTimePreKeyId: envelope.preKey?.oneTimePreKeyId ?? null,
            n: envelope.header.n,
            padded,
            plainBytes: envelope.plaintextBytes,
            cipherBytes: envelope.ciphertext.byteLength,
            held: hold,
            firstOfChain: hadSession && envelope.header.n === 0
          })
        );
      });
      setDraft("");
    } catch (error) {
      if (error instanceof KeyChangedError) setStory(narrateKeyChanged(me, them));
      else setStory({ title: "Couldn't send", what: (error as Error).message, tone: "bad" });
    }
    setSending(false);
    refresh();
  }

  if (fatal) {
    return (
      <ConsoleLayout title="Two Devices" subtitle={`// room ${room}`} onBack={onBack} onReset={onBack}>
        <div className="panel empty-state"><p className="bad-text">{fatal}</p></div>
      </ConsoleLayout>
    );
  }
  if (!ready || !device.current) {
    return (
      <ConsoleLayout title="Two Devices" subtitle={`// room ${room}`} onBack={onBack} onReset={onBack}>
        <div className="panel empty-state">Making this device&apos;s keys...</div>
      </ConsoleLayout>
    );
  }

  const current = device.current;
  const session = current.sessions.get(peerRole);
  const ratchet = session?.ratchet;
  const canSend = Boolean(session) || role === "alice";
  const joinLink = `${window.location.origin}${window.location.pathname}?room=${room}&as=${peerRole}`;
  const peerStatus = !peer.joined ? "hasn't joined yet" : peer.online ? "online" : "offline";

  let blocked: string | null = null;
  if (replaced) blocked = `This chat was opened as ${me} on another tab or device, so this one stopped.`;
  else if (!canSend) blocked = `Alice starts the chat. You can reply once Alice's first message arrives.`;
  else if (!session && !peer.joined) blocked = `Waiting for ${them} to join. On the other device, enter code ${room}.`;

  return (
    <ConsoleLayout title="Two Devices" subtitle={`// you are ${me} · room ${room}`} onBack={onBack} onReset={() => window.location.reload()}>
      {(offline || replaced) && (
        <div className="notice bad top-notice">
          <TriangleAlert size={15} />
          {replaced ? blocked : "Lost contact with the server. Is the computer running the app still on the same Wi-Fi?"}
        </div>
      )}
      <section className="chat-grid">
        <aside className="panel contacts-panel">
          <PanelTitle icon={<Smartphone size={16} />} title="Connection" />
          <div className="contact-row active">
            <div>
              <strong>You are {me}</strong>
              <Badge tone="good">this device</Badge>
            </div>
            <span className="small-label">{them} is</span>
            <Badge tone={peer.online ? "good" : peer.joined ? "warn" : "neutral"}>{peerStatus}</Badge>
          </div>
          {!peer.joined && (
            <div className="share">
              <span className="small-label">On the other device, enter code</span>
              <strong className="room-code">{room}</strong>
              <span className="small-label">or open</span>
              <code>{joinLink}</code>
              <button
                className="terminal-button secondary compact"
                type="button"
                onClick={() => {
                  void navigator.clipboard?.writeText(joinLink).then(() => setCopied(true));
                }}
              >
                <Copy size={14} /> {copied ? "Copied" : "Copy link"}
              </button>
            </div>
          )}

          <PanelTitle icon={<ShieldCheck size={16} />} title={`Is it really ${them}?`} />
          <Hint>The server could hand you someone else&apos;s keys. The safety number lets you check it didn&apos;t.</Hint>
          <div className={`contact-row ${contact?.status === "changed" ? "danger" : ""}`}>
            <div>
              <strong>{them}</strong>
              {!contact ? (
                <Badge>not connected yet</Badge>
              ) : contact.status === "changed" ? (
                <Badge tone="bad">keys changed</Badge>
              ) : contact.status === "verified" ? (
                <Badge tone="good">checked by you</Badge>
              ) : (
                <Badge tone="info">trusted, not checked</Badge>
              )}
            </div>
            <div className="safety">
              <span>Your safety number with {them}</span>
              <code className="safety-number">{number ?? "appears after the first message"}</code>
            </div>
            {number && contact?.status !== "changed" && (
              <p className="hint">
                Hold the two screens side by side (or read it out on a call). If {them}&apos;s screen shows the same digits,
                nobody swapped the keys.
              </p>
            )}
            {contact?.status === "changed" && (
              <p className="hint bad-text">
                The server is now handing out different keys for {them}. Check {them}&apos;s screen before trusting them.
              </p>
            )}
            <div className="row-actions">
              {contact?.status === "changed" ? (
                <button className="terminal-button danger compact" type="button" onClick={() => { current.acceptKeyChange(peerRole); refresh(); setStory({ title: `${me} accepted ${them}'s new keys`, what: `The next message will set up a brand-new session with ${them}'s new keys. Compare the new safety number to be sure.`, tone: "warn" }); }}>
                  Accept new key
                </button>
              ) : (
                contact &&
                contact.status !== "verified" && (
                  <button className="terminal-button secondary compact" type="button" onClick={() => { current.markVerified(peerRole); refresh(); }}>
                    The numbers match
                  </button>
                )
              )}
            </div>
          </div>
        </aside>

        <section className="panel conversation-panel">
          <div className="conversation-header">
            <div>
              <span className="label">{me}&apos;s phone</span>
              <h2>Chat with {them}</h2>
            </div>
            <span className="status-pill">
              <Lock size={14} />
              E2EE ON
            </span>
          </div>

          <div className="message-list">
            <StoryBox story={story} />
            {items.length === 0 ? (
              <div className="empty-state small-empty">
                <p>{role === "alice" ? `No messages yet. Once ${them} has joined, type below and press Send.` : `No messages yet. Alice's first message will show up here by itself.`}</p>
              </div>
            ) : (
              items.map((item) => <Bubble key={item.id} item={item} me={me} them={them} onDeliver={() => deliver(item)} />)
            )}
          </div>

          <div className="composer-wrap">
            <div className="composer-options">
              <label className="check" title="Lock the message now but don't send it yet, to test out-of-order delivery">
                <input type="checkbox" checked={hold} onChange={(event) => setHold(event.target.checked)} />
                hold (send later)
              </label>
              <label className="check" title="Round the message size up to a 64-byte block so its length gives less away">
                <input type="checkbox" checked={padded} onChange={(event) => setPadded(event.target.checked)} />
                hide length (padding)
              </label>
            </div>
            {blocked && !replaced && <p className="composer-blocked"><Hourglass size={13} /> {blocked}</p>}
            <form
              className="composer"
              onSubmit={(event) => {
                event.preventDefault();
                void send();
              }}
            >
              <input value={draft} onChange={(event) => setDraft(event.target.value)} placeholder={`message to ${them}`} aria-label="Message" disabled={Boolean(blocked)} />
              <button className="terminal-button primary compact" type="submit" disabled={sending || Boolean(blocked) || !draft.trim()}>
                <Send size={15} /> {hold ? "Lock + hold" : "Encrypt + send"}
              </button>
            </form>
          </div>
        </section>

        <aside className="panel inspector-panel">
          <PanelTitle icon={<Binary size={16} />} title="Keys on this device" />
          <Hint>These live only on {me}&apos;s device. Watch them change with every message.</Hint>
          {ratchet ? (
            <>
              <div className="metric-grid">
                <Metric label={PLAIN.ratchetSteps} value={ratchet.dhRatchetSteps} />
                <Metric label={PLAIN.counters} value={`${ratchet.Ns} / ${ratchet.Nr}`} />
                <Metric label={PLAIN.stored} value={ratchet.skipped.size} tone={ratchet.skipped.size ? "warn" : "neutral"} />
                <Metric label={`${them}'s one-time keys left on server`} value={peer.oneTimePreKeysLeft} />
              </div>
              <Metric label={PLAIN.myKey} value={previewBytes(ratchet.DHs.publicBytes)} />
              <Metric label={PLAIN.theirKey} value={ratchet.DHr ? previewBytes(base64ToBytes(ratchet.DHr)) : "not yet"} />
              <Metric label={PLAIN.root} value={previewBytes(ratchet.RK)} />
            </>
          ) : (
            <Metric label="Session" value={role === "alice" ? "none yet: your first message sets one up" : "none yet: Alice's first message sets one up"} />
          )}
          <KeyLog events={[...(ratchet?.log ?? []).slice(-6).reverse(), ...current.log.slice(-3).reverse()]} />

          <PanelTitle icon={<Server size={16} />} title="What the server sees" />
          <Hint>This is everything the relay in the middle knows. No message text, no private keys.</Hint>
          <div className="server-log">
            {serverLog.length === 0 ? (
              <span className="dim small">nothing yet</span>
            ) : (
              [...serverLog].reverse().slice(0, 10).map((entry) => (
                <div key={entry.seq}>
                  <span>{entry.text}</span>
                  {entry.detail && <code>{entry.detail}</code>}
                </div>
              ))
            )}
          </div>
        </aside>
      </section>
    </ConsoleLayout>
  );
}

function KeyLog({ events }: { events: { kind: string; label: string; preview: string }[] }) {
  if (!events.length) return null;
  const verb: Record<string, string> = { created: "made", erased: "deleted", ratchet: "new secret", skipped: "saved", used: "used" };
  return (
    <>
      <span className="small-label">key history (newest first)</span>
      <div className="key-log">
        {events.map((event, index) => (
          <code key={`${event.label}-${index}`} className={event.kind}>
            <b>{verb[event.kind] ?? event.kind}</b> {event.label}
          </code>
        ))}
      </div>
    </>
  );
}

function Bubble({ item, me, them, onDeliver }: { item: Item; me: string; them: string; onDeliver: () => void }) {
  const wire = item.wire;
  const cipherBytes = wire ? Math.floor((wire.ciphertext.length * 3) / 4) - (wire.ciphertext.endsWith("==") ? 2 : wire.ciphertext.endsWith("=") ? 1 : 0) : 0;
  const mine = item.dir === "out";
  return (
    <article className={`message ${mine ? "sent" : "received"} ${item.status === "held" ? "transit" : ""} ${item.status === "failed" ? "rejected" : ""}`}>
      <div className="message-top">
        <span>{mine ? `${me} → ${them}` : `${them} → ${me}`}</span>
        {item.status === "held" && <Badge tone="warn"><Hourglass size={11} /> held, not sent</Badge>}
        {item.status === "sent" && <Badge tone="info">sent, locked</Badge>}
        {item.status === "received" && <Badge tone="good">unlocked on this device</Badge>}
        {item.status === "failed" && <Badge tone="bad">couldn&apos;t unlock</Badge>}
      </div>
      <p className={item.status === "failed" ? "bad-text" : ""}>{item.text}</p>
      {wire && (
        <>
          <span className="small-label">what actually travelled</span>
          <code>{preview(wire.ciphertext, 22, 12)}</code>
          <div className="message-meta">
            {item.plainBytes ? `${item.plainBytes} bytes of text → ` : ""}
            {cipherBytes} bytes scrambled{wire.header.padded ? " (padded)" : " (exact length visible)"} · key #{wire.header.n} on this chain
            {wire.preKey ? " · setup info attached" : ""}
          </div>
        </>
      )}
      {item.note && <div className="badges"><Badge tone="info">{item.note}</Badge></div>}
      {item.status === "held" && (
        <button className="terminal-button secondary compact deliver" type="button" onClick={onDeliver}>
          Send it now
        </button>
      )}
    </article>
  );
}
