"use client";

import { useEffect, useState } from "react";
import { KeyRound, MessageSquareText, Smartphone } from "lucide-react";
import ChatMode from "@/components/ChatMode";
import KeyGenMode from "@/components/KeyGenMode";
import TwoDeviceMode from "@/components/TwoDeviceMode";

type Mode = "home" | "chat" | "keygen" | "two";
type Invite = { room: string; role: "alice" | "bob" };

export default function Home() {
  const [mode, setMode] = useState<Mode>("home");
  const [invite, setInvite] = useState<Invite | null>(null);

  // A join link (?room=CODE&as=bob) opens Two Devices straight away.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const room = params.get("room");
    const role = params.get("as");
    if (room && (role === "alice" || role === "bob")) {
      setInvite({ room, role });
      setMode("two");
    }
  }, []);

  return (
    <main className="shell">
      <div className="scanline" />
      {mode === "home" && (
        <section className="login-frame" aria-labelledby="app-title">
          <div className="top-rule" />
          <div className="brand-block">
            <p className="eyebrow">// literature survey project</p>
            <h1 id="app-title">Cipher in Motion</h1>
            <p className="subtitle">forward secrecy messenger demo</p>
          </div>

          <div className="mode-stack">
            <button className="terminal-button primary" type="button" onClick={() => setMode("chat")}>
              <MessageSquareText size={18} />
              Chat Mode -&gt;
            </button>
            <p className="mode-hint">Play both Alice and Bob on one screen, with step-by-step explanations and an attack lab.</p>
            <button className="terminal-button primary" type="button" onClick={() => setMode("two")}>
              <Smartphone size={18} />
              Two Devices -&gt;
            </button>
            <p className="mode-hint">A real encrypted chat between two phones or laptops on the same Wi-Fi.</p>
            <button className="terminal-button secondary" type="button" onClick={() => setMode("keygen")}>
              <KeyRound size={18} />
              Key Gen Process -&gt;
            </button>
            <p className="mode-hint">Read every step of one full key exchange, from key creation to decryption.</p>
          </div>

          <div className="divider" />

          <div className="system-readout">
            <span>Handshake</span>
            <strong>X3DH (signed + one-time prekeys)</strong>
            <span>Ratchet</span>
            <strong>Double Ratchet, HMAC + ECDH</strong>
            <span>Cipher</span>
            <strong>AES-256-GCM, identity-bound AAD</strong>
          </div>
        </section>
      )}
      {mode === "chat" && <ChatMode onBack={() => setMode("home")} />}
      {mode === "keygen" && <KeyGenMode onBack={() => setMode("home")} />}
      {mode === "two" && (
        <TwoDeviceMode
          onBack={() => {
            setInvite(null);
            setMode("home");
            window.history.replaceState(null, "", window.location.pathname);
          }}
          initialRoom={invite?.room}
          initialRole={invite?.role}
        />
      )}
    </main>
  );
}
