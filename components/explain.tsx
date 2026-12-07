import { Info, Lightbulb, ShieldAlert, ShieldCheck } from "lucide-react";
import type { ReactNode } from "react";

/**
 * Plain-language narration shared by Chat Mode and Two-Device mode. Each action produces a
 * Story: what just happened, why it matters, and what to try next. Jargon is kept to one
 * bracketed term per sentence so people can look it up if they want to.
 */

export type Tone = "info" | "good" | "warn" | "bad";
export type Story = { title: string; what: string; why?: string; next?: string; tone?: Tone };

export function StoryBox({ story }: { story: Story | null }) {
  if (!story) return null;
  const tone = story.tone ?? "info";
  const Icon = tone === "bad" || tone === "warn" ? ShieldAlert : tone === "good" ? ShieldCheck : Info;
  return (
    <div className={`story ${tone}`} role="status" aria-live="polite">
      <div className="story-title">
        <Icon size={15} />
        <span>What just happened</span>
      </div>
      <strong>{story.title}</strong>
      <p>{story.what}</p>
      {story.why && (
        <p className="story-why">
          <b>Why it matters:</b> {story.why}
        </p>
      )}
      {story.next && (
        <p className="story-next">
          <Lightbulb size={13} /> <b>Try next:</b> {story.next}
        </p>
      )}
    </div>
  );
}

/** One-line explanation under a panel title. */
export function Hint({ children }: { children: ReactNode }) {
  return <p className="panel-hint">{children}</p>;
}

/** Numbered "how to use this screen" list for empty states. */
export function Steps({ items }: { items: ReactNode[] }) {
  return (
    <ol className="how-to">
      {items.map((item, index) => (
        <li key={index}>{item}</li>
      ))}
    </ol>
  );
}

type SendFacts = {
  from: string;
  to: string;
  /** This message set up the session (fetched keys, ran X3DH). */
  newSession: boolean;
  /** The session is still waiting for a first reply, so setup info rides along. */
  carriesSetup: boolean;
  oneTimePreKeyId: number | null;
  n: number;
  padded: boolean;
  plainBytes: number;
  cipherBytes: number;
  held: boolean;
  firstOfChain: boolean;
};

export function narrateSend(f: SendFacts): Story {
  const lock = `${f.from}'s app turned ${f.plainBytes} bytes of text into ${f.cipherBytes} bytes of scrambled data${
    f.padded ? " (padded, so the length gives little away)" : " (not padded, so its exact length shows)"
  }.`;
  const transit = f.held
    ? ` It's being held "in transit" for now: press Deliver on it later to see a late message still unlock.`
    : "";
  if (f.newSession) {
    return {
      title: `${f.from} set up a secret with ${f.to} and sent the first message`,
      what:
        `${f.from} asked the server for ${f.to}'s public keys, checked ${f.to}'s signature on them, and mixed them with a brand-new key of their own. ` +
        `That gives a shared secret that only ${f.from} and ${f.to} can work out, even though ${f.to} wasn't online (X3DH). ` +
        `${f.oneTimePreKeyId !== null ? `It used ${f.to}'s one-time key #${f.oneTimePreKeyId}, which the server then deleted. ` : `${f.to} had no one-time keys left, so it used the weaker 3-key version. `}` +
        `${lock} The key that locked it was deleted right after.${transit}`,
      why: "The server passed the keys along but can't compute the secret, so it can't read anything.",
      next: f.held ? `Send another message, then deliver the held one.` : `Switch to ${f.to} and send a reply.`
    };
  }
  return {
    title: `${f.from} sent message #${f.n}${f.firstOfChain ? " on a fresh key chain" : ""}`,
    what:
      (f.firstOfChain
        ? `This is ${f.from}'s first message since ${f.to}'s last reply, so it uses keys from a brand-new secret both sides just made (DH ratchet). `
        : `${f.from} stepped the key chain forward once to get a new key just for this message (symmetric ratchet). `) +
      `${lock} That key was then deleted.` +
      (f.carriesSetup ? ` ${f.to} hasn't replied yet, so the setup info is attached again in case they missed it.` : "") +
      transit,
    why: f.firstOfChain
      ? "Mixing in a fresh secret on every reply means a thief who copies the phone gets locked out again soon (healing)."
      : "Each message has its own key, and old keys are gone, so stealing the phone later can't unlock earlier messages (forward secrecy).",
    next: f.held ? "Send another message, then deliver the held one." : `Switch to ${f.to} to reply, or tick "hold in transit" and send two in a row.`
  };
}

type ReceiveFacts = {
  from: string;
  to: string;
  newSession: boolean;
  ratcheted: boolean;
  usedSkippedKey: boolean;
};

export function narrateReceive(f: ReceiveFacts): Story {
  if (f.newSession) {
    return {
      title: `${f.to} worked out the same secret and unlocked the message`,
      what:
        `${f.to} wasn't online when ${f.from} started. Using the setup info attached to the message and ${f.to}'s own private keys, ${f.to}'s app worked out exactly the same secret ${f.from} made, then unlocked the message. ` +
        `${f.to} then deleted the one-time key it used.`,
      why: "Because that one-time key is gone, someone replaying this exact message later can't start the session again.",
      next: `${f.to} can now reply. Watch the key list on the right change.`,
      tone: "good"
    };
  }
  if (f.usedSkippedKey) {
    return {
      title: `A late message from ${f.from} still unlocked`,
      what: `This message arrived after newer ones. When ${f.to} got the newer ones, the app saved a key for the missing message. It just used that saved key and deleted it.`,
      why: "Messages can arrive out of order on real networks. Saving only the few keys that are still needed keeps old messages safe.",
      tone: "good"
    };
  }
  if (f.ratcheted) {
    return {
      title: `${f.to} got ${f.from}'s reply and both sides moved to new keys`,
      what: `${f.from}'s message carried a new public key. ${f.to} combined it with a key of their own to make a fresh secret, deleted the old one, and started a new key chain (DH ratchet).`,
      why: "If an attacker had copied the old keys, they can't follow this step, because it uses new private keys they never saw.",
      tone: "good"
    };
  }
  return {
    title: `${f.to} unlocked message from ${f.from}`,
    what: `${f.to}'s app stepped its key chain forward once, got the matching key, unlocked the message, and deleted that key.`,
    tone: "good"
  };
}

export function narrateRejected(to: string, reason: string): Story {
  return {
    title: `${to}'s app refused a message`,
    what: `It couldn't be unlocked: ${reason}`,
    why: "A message that doesn't pass the lock check is thrown away, and nothing in the session changes.",
    tone: "bad"
  };
}

export function narrateKeyChanged(from: string, to: string): Story {
  return {
    title: `${from}'s app stopped: ${to}'s keys changed`,
    what: `The server is now handing out different keys for ${to} than the ones ${from} saw before. That happens when ${to} reinstalls or reloads the app, but it's also exactly what someone in the middle would do.`,
    why: "The app won't send until you decide. Compare safety numbers with the other person first.",
    next: `If the safety numbers match on both screens, press "Accept new key" and send again.`,
    tone: "bad"
  };
}

/** Plain names for the inspector metrics. */
export const PLAIN = {
  ratchetSteps: "Fresh secrets made (DH ratchet)",
  counters: "Messages sent / received on this chain",
  prevChain: "Sent on previous chain",
  stored: "Saved keys for late messages",
  myKey: "My current public ratchet key",
  theirKey: "Their current public ratchet key",
  root: "Root secret",
  chains: "Sending / receiving chain keys"
};
