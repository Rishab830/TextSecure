"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Binary,
  Hourglass,
  Lock,
  ShieldAlert,
  ShieldCheck,
  Skull,
  Smartphone,
  Terminal,
  Zap
} from "lucide-react";
import { Device, Envelope, KeyChangedError, PreKeyServer } from "@/lib/protocol/device";
import { safetyNumber } from "@/lib/protocol/identity";
import { base64ToBytes, bytesToBase64, preview, previewBytes } from "@/lib/protocol/primitives";
import { RatchetState, attackerRead } from "@/lib/protocol/ratchet";
import type { KeyEvent } from "@/lib/protocol/trace";
import { Hint, PLAIN, Steps, Story, StoryBox, narrateKeyChanged, narrateReceive, narrateRejected, narrateSend } from "./explain";
import { Badge, ConsoleLayout, Metric, PanelTitle } from "./ui";

type Party = "alice" | "bob";
const other = (party: Party): Party => (party === "alice" ? "bob" : "alice");
const NAMES: Record<string, string> = { alice: "Alice", bob: "Bob", mallory: "Mallory" };

type Item = {
  id: string;
  envelope: Envelope;
  from: Party;
  to: Party;
  text: string;
  status: "transit" | "delivered" | "rejected" | "intercepted";
  received?: string;
  error?: string;
  notes: string[];
  attacker?: { ok: boolean; text?: string; when: "past" | "live" };
};

type World = {
  server: PreKeyServer;
  alice: Device;
  bob: Device;
  mallory: Device;
  seized: RatchetState | null;
};

const DRAFTS: Record<Party, string[]> = {
  alice: ["Prekey bundle verified. Hi Bob!", "Did the slides upload?", "Meet at the lab at 6.", "ok"],
  bob: ["Got it, I was offline.", "Yes, all 16 slides.", "See you there.", "ok"]
};

async function createWorld(): Promise<World> {
  const server = new PreKeyServer();
  const [alice, bob, mallory] = await Promise.all([
    Device.create("alice", "Alice"),
    Device.create("bob", "Bob"),
    Device.create("mallory", "Mallory")
  ]);
  server.publish(alice);
  server.publish(bob);
  return { server, alice, bob, mallory, seized: null };
}

export default function ChatMode({ onBack }: { onBack: () => void }) {
  const world = useRef<World | null>(null);
  const [, setVersion] = useState(0);
  const refresh = useCallback(() => setVersion((v) => v + 1), []);
  const [items, setItems] = useState<Item[]>([]);
  const [sender, setSender] = useState<Party>("alice");
  const [draft, setDraft] = useState(DRAFTS.alice[0]);
  const [hold, setHold] = useState(false);
  const [padded, setPadded] = useState(true);
  const [stories, setStories] = useState<Story[]>([]);
  /** Show what just happened. `append` keeps the previous step, e.g. "sent" then "received". */
  const tell = useCallback((story: Story, append = false) => setStories((list) => (append ? [...list, story] : [story])), []);
  const [numbers, setNumbers] = useState<{ alice: string | null; bob: string | null }>({ alice: null, bob: null });
  const [busy, setBusy] = useState(false);

  const reset = useCallback(async () => {
    setBusy(true);
    world.current = await createWorld();
    setItems([]);
    setSender("alice");
    setDraft(DRAFTS.alice[0]);
    tell({
      title: "Alice and Bob each made their keys",
      what:
        "Each of them created a long-term identity key, a signed prekey and 5 one-time prekeys, then put only the PUBLIC parts on the server. Bob is now offline.",
      why: "That's what lets Alice start a secure chat with Bob even though Bob isn't online.",
      next: 'Press "Alice: Encrypt + Send" below.'
    });
    setBusy(false);
    refresh();
  }, [refresh]);

  useEffect(() => {
    void reset();
  }, [reset]);

  const w = world.current;

  // Safety numbers as each side currently sees them.
  const aliceContact = w?.alice.contacts.get("bob");
  const bobContact = w?.bob.contacts.get("alice");
  useEffect(() => {
    if (!w) return;
    void (async () => {
      setNumbers({
        alice: aliceContact ? await safetyNumber(w.alice.identity.fingerprintBytes, aliceContact.fingerprintBytes) : null,
        bob: bobContact ? await safetyNumber(w.bob.identity.fingerprintBytes, bobContact.fingerprintBytes) : null
      });
    })();
  }, [w, aliceContact, bobContact, aliceContact?.fingerprint, bobContact?.fingerprint]);

  const patch = (id: string, change: Partial<Item>) =>
    setItems((current) => current.map((item) => (item.id === id ? { ...item, ...change } : item)));

  async function deliver(item: Item, append = false) {
    if (!w) return;
    const env = item.envelope;
    const target = env.deliverTo === "mallory" ? w.mallory : env.deliverTo === "alice" ? w.alice : w.bob;
    try {
      const result = await target.receive(env);
      const notes = [...item.notes];
      if (result.newSession) notes.push(`${NAMES[env.deliverTo]} ran X3DH from the prekey header`);
      if (result.ratcheted) notes.push("DH ratchet step");
      if (result.usedSkippedKey) notes.push("late message: stored key used, then erased");
      let attacker = item.attacker;
      if (w.seized && env.deliverTo === "bob" && !attacker) {
        const read = await attackerRead(w.seized, "to-victim", env.header, env.ciphertext);
        if (read.ok) w.seized = read.state;
        attacker = { ok: read.ok, text: read.plaintext, when: "live" };
      }
      patch(item.id, {
        status: env.deliverTo === "mallory" ? "intercepted" : "delivered",
        received: result.plaintext,
        notes,
        attacker
      });
      if (env.deliverTo === "mallory") {
        tell({
          title: "Mallory read Alice's message",
          what: "The server gave Alice Mallory's keys instead of Bob's, and Alice accepted them. So the secret Alice made is shared with Mallory, not Bob. Bob never got this message.",
          why: "Encryption only protects you if you're talking to the right person. This is what checking safety numbers catches.",
          next: 'Compare the two safety numbers on the left: they don\'t match. Then press "Server stops attacking".',
          tone: "bad"
        }, append);
      } else {
        tell(
          attacker && !attacker.ok && w.seized
            ? {
                ...narrateReceive({ from: NAMES[env.from], to: NAMES[env.deliverTo], ...result }),
                title: "The attacker is locked out again",
                why: "The thief copied Bob's keys earlier, but this message used a fresh secret made from keys the thief never saw (healing).",
                tone: "good"
              }
            : attacker?.ok
              ? {
                  ...narrateReceive({ from: NAMES[env.from], to: NAMES[env.deliverTo], ...result }),
                  why: "The thief who copied Bob's phone could read this one too, because it still used the copied key chain. Keep replying: one round trip locks them out.",
                  tone: "warn"
                }
              : narrateReceive({ from: NAMES[env.from], to: NAMES[env.deliverTo], ...result }),
          append
        );
      }
    } catch (error) {
      patch(item.id, { status: "rejected", error: (error as Error).message });
      tell(narrateRejected(NAMES[env.deliverTo], (error as Error).message), append);
    }
    refresh();
  }

  async function send() {
    if (!w || !draft.trim() || busy) return;
    setBusy(true);
    const from = sender;
    const to = other(from);
    try {
      const hadSession = w[from].sessions.has(to);
      const envelope = await w[from].send(w.server, to, draft.trim(), { padded });
      tell(
        narrateSend({
          from: NAMES[from],
          to: NAMES[to],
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
      const notes: string[] = [];
      if (envelope.preKey) notes.push(`prekey message (OPK #${envelope.preKey.oneTimePreKeyId ?? "none"})`);
      let attacker: Item["attacker"];
      if (w.seized && from === "bob") {
        const read = await attackerRead(w.seized, "from-victim", envelope.header, envelope.ciphertext);
        attacker = { ok: read.ok, text: read.plaintext, when: "live" };
      }
      const item: Item = { id: envelope.id, envelope, from, to, text: draft.trim(), status: "transit", notes, attacker };
      setItems((current) => [...current, item]);
      const pool = DRAFTS[from];
      setDraft(pool[(pool.indexOf(draft.trim()) + 1) % pool.length]);
      if (!hold) await deliver(item, true);
    } catch (error) {
      if (error instanceof KeyChangedError) {
        tell(narrateKeyChanged(NAMES[from], NAMES[to]));
      } else {
        const message = (error as Error).message;
        tell(
          message.startsWith("No sending chain")
            ? {
                title: `${NAMES[from]} can't send yet`,
                what: `${NAMES[from]} hasn't received anything from ${NAMES[other(from)]} yet, so there's no shared secret to lock a message with.`,
                next: `Switch to ${NAMES[other(from)]} and send the first message.`,
                tone: "warn"
              }
            : { title: "Couldn't send", what: message, tone: "bad" }
        );
      }
    }
    setBusy(false);
    refresh();
  }

  async function bobReinstalls() {
    if (!w) return;
    setBusy(true);
    w.bob = await Device.create("bob", "Bob");
    w.server.publish(w.bob);
    w.alice.dropSession("bob");
    w.seized = null;
    tell({
      title: "Bob reinstalled the app",
      what: "Bob's phone now has a brand-new identity key and the old session is gone. The server has Bob's new public keys.",
      why: "To Alice this looks exactly like an attacker swapping keys, so Alice's app will stop and ask before sending.",
      next: "Send as Alice. You'll get a key-change warning on the left.",
      tone: "warn"
    });
    setBusy(false);
    refresh();
  }

  function serverSwapsKeys() {
    if (!w) return;
    w.server.substitute("bob", w.mallory);
    w.alice.dropSession("bob");
    tell(
      aliceContact
        ? {
            title: "The server is now lying about Bob's keys",
            what: "When Alice asks for Bob's keys, the server hands over Mallory's instead. Alice already knows Bob's real key from before.",
            why: "So Alice's app will notice the key is different and refuse to send.",
            next: "Send as Alice and watch it get blocked.",
            tone: "warn"
          }
        : {
            title: "The server is now lying about Bob's keys",
            what: "When Alice asks for Bob's keys, the server hands over Mallory's instead. Alice has never talked to Bob, so there's nothing to compare against and Alice's app will trust them (trust on first use).",
            why: "This is the weak spot of first contact. Only comparing safety numbers in person catches it.",
            next: "Send as Alice, then look at who actually reads it.",
            tone: "warn"
          }
    );
    refresh();
  }

  function serverBehaves() {
    if (!w) return;
    w.server.publish(w.bob);
    w.alice.dropSession("bob");
    tell({
      title: "The server stopped attacking",
      what: "The server hands out Bob's real keys again. Alice's next message will start a fresh session with the real Bob.",
      next: "If Alice accepted Mallory's key earlier, Alice will now see a key-change warning. That's the alarm working."
    });
    refresh();
  }

  async function seizeBob() {
    if (!w) return;
    const snapshot = w.bob.snapshot("alice");
    if (!snapshot) {
      tell({ title: "Nothing to steal yet", what: "Bob has no conversation keys yet. Send a message first, then try this.", tone: "warn" });
      return;
    }
    w.seized = snapshot;
    const evaluated = await Promise.all(
      items.map(async (item) => {
        if (item.envelope.deliverTo === "mallory") return item;
        const read = await attackerRead(
          snapshot,
          item.from === "bob" ? "from-victim" : "to-victim",
          item.envelope.header,
          item.envelope.ciphertext
        );
        return { ...item, attacker: { ok: read.ok, text: read.plaintext, when: "past" as const } };
      })
    );
    setItems(evaluated);
    const exposed = evaluated.filter((item) => item.attacker?.ok).length;
    tell({
      title: "An attacker copied everything on Bob's phone",
      what: `They tried all ${evaluated.length} earlier message(s) with the stolen keys and could read ${exposed}${exposed ? " (only ones still in transit, whose keys hadn't been used and deleted yet)" : ""}. Each message shows a red or green badge.`,
      why: "Keys for old messages were deleted after use, so there was nothing left to steal for them (forward secrecy).",
      next: "Keep chatting both ways. The next message to Bob is readable by the attacker; after one reply each way, they're locked out (healing).",
      tone: "warn"
    });
    refresh();
  }

  if (!w) {
    return (
      <ConsoleLayout title="Chat Mode" subtitle="// generating keys" onBack={onBack} onReset={reset}>
        <div className="panel empty-state">Generating identity keys and prekeys...</div>
      </ConsoleLayout>
    );
  }

  const me = w[sender];
  const peer = other(sender);
  const contact = me.contacts.get(peer);
  const session = me.sessions.get(peer);
  const ratchet = session?.ratchet;
  const numbersMatch = numbers.alice !== null && numbers.alice === numbers.bob;
  const substituted = w.server.isSubstituted("bob");

  const trustBadge = !contact ? (
    <Badge>no contact yet</Badge>
  ) : contact.status === "changed" ? (
    <Badge tone="bad">key changed</Badge>
  ) : contact.status === "verified" ? (
    <Badge tone="good">verified</Badge>
  ) : (
    <Badge tone="info">TOFU, unverified</Badge>
  );

  const sessionLog = (ratchet?.log ?? []).slice(-6).reverse();
  const deviceLog = me.log.slice(-4).reverse();

  return (
    <ConsoleLayout title="Chat Mode" subtitle="// alice and bob, end to end" onBack={onBack} onReset={reset}>
      <section className="chat-grid">
        <aside className="panel contacts-panel">
          <PanelTitle icon={<ShieldCheck size={16} />} title={`${NAMES[sender]}'s contact`} />
          <Hint>Whose keys {NAMES[sender]} has saved for {NAMES[peer]}, and whether {NAMES[sender]} has checked them.</Hint>
          <div className={`contact-row active ${contact?.status === "changed" ? "danger" : ""}`}>
            <div>
              <strong>{NAMES[peer]}</strong>
              {trustBadge}
            </div>
            <code>{contact?.fingerprint ?? "fetched on first message"}</code>
            {contact?.pending && (
              <>
                <span className="small-label">server now presents</span>
                <code className="bad-text">{contact.pending.fingerprint}</code>
              </>
            )}
            <div className="row-actions">
              {contact?.status === "changed" ? (
                <button className="terminal-button danger compact" type="button" onClick={() => { me.acceptKeyChange(peer); refresh(); }}>
                  Accept new key
                </button>
              ) : (
                contact && contact.status !== "verified" && (
                  <button className="terminal-button secondary compact" type="button" onClick={() => { me.markVerified(peer); refresh(); }}>
                    Mark verified
                  </button>
                )
              )}
            </div>
          </div>

          <PanelTitle icon={<Binary size={16} />} title="Safety numbers" />
          <Hint>A fingerprint of both people&apos;s keys. Same number on both sides means nobody is in the middle.</Hint>
          <div className="safety">
            <span>Alice sees</span>
            <code>{numbers.alice ?? "no session"}</code>
            <span>Bob sees</span>
            <code>{numbers.bob ?? "no session"}</code>
            {numbers.alice && numbers.bob && (
              <Badge tone={numbersMatch ? "good" : "bad"}>{numbersMatch ? "match: no MITM" : "mismatch: someone is in the middle"}</Badge>
            )}
            <p className="hint">Compare these in person or over a call before marking a contact verified.</p>
          </div>

          <PanelTitle icon={<Skull size={16} />} title="Attack lab" />
          <Hint>Things that go wrong in real life. Click one, then keep chatting and read the box in the middle.</Hint>
          <div className="attack-stack">
            {substituted ? (
              <button className="terminal-button secondary compact" type="button" onClick={serverBehaves}>
                Server stops attacking
              </button>
            ) : (
              <button className="terminal-button danger compact" type="button" onClick={serverSwapsKeys}>
                <ShieldAlert size={14} /> Server swaps Bob&apos;s keys
              </button>
            )}
            <button className="terminal-button danger compact" type="button" onClick={bobReinstalls} disabled={busy}>
              <Smartphone size={14} /> Bob reinstalls app
            </button>
            <button className="terminal-button danger compact" type="button" onClick={seizeBob} disabled={busy || Boolean(w.seized)}>
              <Skull size={14} /> {w.seized ? "Bob's phone seized" : "Seize Bob's phone"}
            </button>
          </div>
        </aside>

        <section className="panel conversation-panel">
          <div className="conversation-header">
            <div>
              <span className="label">Secure channel</span>
              <h2>Alice / Bob</h2>
            </div>
            <span className="status-pill">
              <Lock size={14} />
              E2EE ON
            </span>
          </div>

          <div className="message-list">
            {stories.map((story, index) => (
              <StoryBox key={index} story={story} />
            ))}
            {items.length === 0 ? (
              <div className="empty-state">
                <Terminal size={28} />
                <Steps
                  items={[
                    <>You play both people. The <b>Alice / Bob</b> switch below picks who is typing.</>,
                    <>Press <b>Encrypt + Send</b>. Every message gets its own key, which is deleted once used.</>,
                    <>Switch to Bob and reply. Watch <b>Bob&apos;s session</b> on the right change.</>,
                    <>Then try the <b>Attack lab</b> on the left. This box explains each step as you go.</>
                  ]}
                />
              </div>
            ) : (
              items.map((item) => <MessageCard key={item.id} item={item} onDeliver={() => deliver(item)} />)
            )}
          </div>

          <div className="composer-wrap">
            <div className="composer-options">
              <div className="segmented" role="group" aria-label="Send as">
                {(["alice", "bob"] as Party[]).map((party) => (
                  <button
                    key={party}
                    type="button"
                    className={sender === party ? "active" : ""}
                    onClick={() => {
                      setSender(party);
                      setDraft(DRAFTS[party][0]);
                    }}
                  >
                    {NAMES[party]}
                  </button>
                ))}
              </div>
              <label className="check">
                <input type="checkbox" checked={hold} onChange={(event) => setHold(event.target.checked)} />
                hold in transit
              </label>
              <label className="check">
                <input type="checkbox" checked={padded} onChange={(event) => setPadded(event.target.checked)} />
                pad length
              </label>
            </div>
            <form
              className="composer"
              onSubmit={(event) => {
                event.preventDefault();
                void send();
              }}
            >
              <input value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="type secure message" aria-label="Message" />
              <button className="terminal-button primary compact" type="submit" disabled={busy}>
                <Zap size={15} />
                {NAMES[sender]}: Encrypt + Send
              </button>
            </form>
          </div>
        </section>

        <aside className="panel inspector-panel">
          <PanelTitle icon={<Binary size={16} />} title={`${NAMES[sender]}'s session`} />
          <Hint>The secret keys on {NAMES[sender]}&apos;s phone right now. They change with every message.</Hint>
          {ratchet ? (
            <>
              <div className="metric-grid">
                <Metric label={PLAIN.ratchetSteps} value={ratchet.dhRatchetSteps} />
                <Metric label={PLAIN.counters} value={`${ratchet.Ns} / ${ratchet.Nr}`} />
                <Metric label={PLAIN.prevChain} value={ratchet.PN} />
                <Metric label={PLAIN.stored} value={ratchet.skipped.size} tone={ratchet.skipped.size ? "warn" : "neutral"} />
              </div>
              <Metric label={PLAIN.myKey} value={previewBytes(ratchet.DHs.publicBytes)} />
              <Metric label={PLAIN.theirKey} value={ratchet.DHr ? previewBytes(base64ToBytes(ratchet.DHr)) : "not yet"} />
              <Metric label={PLAIN.root} value={previewBytes(ratchet.RK)} />
              <Metric label={PLAIN.chains} value={`${previewBytes(ratchet.CKs, 6, 4)} / ${previewBytes(ratchet.CKr, 6, 4)}`} />
              {session?.preKeyHeader && <Metric label="status" value={`waiting for ${NAMES[peer]}'s first reply (setup info attached to each message)`} tone="info" />}
            </>
          ) : (
            <Metric label="session" value={sender === "alice" ? "none yet: Alice's first message sets up a shared secret (X3DH)" : "none yet: Bob gets one when Alice's first message arrives"} />
          )}
          <Metric label="Bob's one-time keys left on the server" value={w.server.oneTimePreKeysLeft("bob")} />
          {w.seized && <Metric label="attacker" value="holds a copy of Bob's state" tone="bad" />}
          <KeyLog title="conversation keys (newest first)" events={sessionLog} />
          <KeyLog title="long-term keys (newest first)" events={deviceLog} />
        </aside>
      </section>
    </ConsoleLayout>
  );
}

const VERB: Record<string, string> = { created: "made", erased: "deleted", ratchet: "new secret", skipped: "saved", used: "used" };

function KeyLog({ title, events }: { title: string; events: KeyEvent[] }) {
  if (!events.length) return null;
  return (
    <>
      <span className="small-label">{title}</span>
      <div className="key-log">
        {events.map((event, index) => (
          <code key={`${event.label}-${index}`} className={event.kind}>
            <b>{VERB[event.kind] ?? event.kind}</b> {event.label} <i>{event.preview}</i>
          </code>
        ))}
      </div>
    </>
  );
}

function MessageCard({ item, onDeliver }: { item: Item; onDeliver: () => void }) {
  const env = item.envelope;
  const label = `${NAMES[item.from]} -> ${NAMES[item.to]}`;
  return (
    <article className={`message ${item.from === "alice" ? "sent" : "received"} ${item.status}`}>
      <div className="message-top">
        <span>{label}</span>
        {item.status === "transit" && <Badge tone="warn"><Hourglass size={11} /> in transit, not delivered</Badge>}
        {item.status === "delivered" && <Badge tone="good">unlocked by {NAMES[env.deliverTo]}</Badge>}
        {item.status === "intercepted" && <Badge tone="bad">delivered to Mallory</Badge>}
        {item.status === "rejected" && <Badge tone="bad">rejected</Badge>}
      </div>
      <p>
        {item.status === "transit" && <span className="dim">[encrypted; {NAMES[item.from]} typed: </span>}
        {item.status === "transit" ? <span className="dim">{item.text}]</span> : item.status === "rejected" ? <span className="bad-text">{item.error}</span> : item.received}
      </p>
      {item.status === "intercepted" && (
        <p className="bad-text small">Mallory decrypted this with the keys the server swapped in. Bob never received it.</p>
      )}
      <span className="small-label">what the server sees</span>
      <code>{preview(bytesToBase64(env.ciphertext), 22, 12)}</code>
      <div className="message-meta">
        {env.plaintextBytes} bytes of text → {env.ciphertext.byteLength} bytes scrambled
        {env.header.padded ? " (padded)" : " (not padded: exact length shows)"} · key #{env.header.n} on this chain · ~{env.wireBytes} B sent
      </div>
      {(item.notes.length > 0 || item.attacker) && (
        <div className="badges">
          {item.notes.map((note) => (
            <Badge key={note} tone="info">{note}</Badge>
          ))}
          {item.attacker && (
            <Badge tone={item.attacker.ok ? "bad" : "good"}>
              {item.attacker.ok ? `attacker reads: "${item.attacker.text}"` : `attacker can't decrypt${item.attacker.when === "past" ? " (forward secrecy)" : " (healed)"}`}
            </Badge>
          )}
        </div>
      )}
      {item.status === "transit" && (
        <button className="terminal-button secondary compact deliver" type="button" onClick={onDeliver}>
          Deliver now (late)
        </button>
      )}
    </article>
  );
}
