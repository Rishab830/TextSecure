# Cipher in Motion

Cipher in Motion is an interactive, browser-based secure messenger that demonstrates forward secrecy. It accompanies the literature survey in this repository (11 papers, from Frosch et al.'s *How Secure is TextSecure?* to recent SLRs) and implements the design direction that survey arrives at:

**Authenticate → Establish keys offline → Ratchet → Encrypt → Delete old key material**

Two parties, Alice and Bob, run a real X3DH handshake and a full Double Ratchet in the browser. Each has their own device state; the receiver derives every key independently. A built-in "attack lab" shows what each defence stops and what it doesn't.

> [!IMPORTANT]
> This is an educational prototype, not a production messenger. It keeps all state in memory, uses P-256 instead of Signal's Curve25519, and has not been audited.

## Features

**Chat Mode**: a working two-party messenger
- Alice can message Bob while he is offline (prekey bundle on an untrusted server); Bob rebuilds the session from the prekey header when he comes online.
- Both sides can send. Every reply triggers a Diffie–Hellman ratchet step; every message uses a new key that is erased after use.
- **Hold in transit**: delay a message, send more, then deliver it late. It still decrypts via a stored skipped key, which is then erased.
- **Pad length**: toggle ISO/IEC 7816-4 padding to 64-byte blocks and compare ciphertext sizes (traffic-analysis awareness).
- Contact trust: trust-on-first-use pinning, a 60-digit safety number shown from *both* sides, manual "mark verified", and a blocking key-change warning.
- Attack lab:
  - **Server swaps Bob's keys**: a malicious server hands out Mallory's bundle. With Bob already pinned, Alice is blocked; on first contact, TOFU accepts it and only the safety-number mismatch reveals it. Accepting anyway shows Mallory reading the message.
  - **Bob reinstalls app**: a legitimate key change, which triggers the same warning.
  - **Seize Bob's phone**: an attacker copies Bob's current ratchet state. Every earlier delivered message stays unreadable (forward secrecy); the next messages on the stolen chain are readable; after one round trip with fresh DH keys the attacker is locked out again (post-compromise healing).
- Session inspector: ratchet counters, root/chain key previews, stored late keys, one-time prekeys left on the server, and logs of every key created and erased.

Every action in Chat Mode is narrated in a "What just happened" box: what the app did, why it matters, and what to try next.

**Two Devices**: a real chat between two phones or laptops on the same Wi-Fi
- One device starts a chat and becomes Alice; the other enters the 4-letter code (or opens the join link) and becomes Bob.
- Each device generates and keeps its own private keys. The relay (a route in this app, `app/api/relay`) only stores public prekey bundles and forwards ciphertext; a "What the server sees" panel shows its full log.
- Safety numbers appear on both screens to compare side by side. Reloading a page gives that device new keys, like a reinstall, and the other side gets a key-change warning.
- "Hold (send later)" locks a message now and sends it later, to show out-of-order delivery across devices.

**Key Gen Process**: a 22-step protocol trace from one real run with fresh keys
- Identity generation, signed prekey upload, prekey verification, ephemeral key, the four X3DH DH outputs, HKDF, ratchet initialisation, encryption, Bob's side of X3DH, one-time-prekey erasure, decryption, a DH ratchet step.
- Four attacks that must fail: tampered signed prekey, flipped ciphertext bit, identity re-labelling (unknown key-share), and replay of the first message.
- A forward-secrecy check against a seized device, a safety-number comparison, and a padding observation.
- Each step lists the algorithm, inputs, outputs, verification, failure mode, and the paper it comes from.

## Cryptographic model

All primitives come from the browser's Web Crypto API. No custom ciphers.

| Purpose | Implementation |
| --- | --- |
| Identity | ECDSA P-256 signing key + ECDH P-256 agreement key; the signing key certifies the agreement key |
| Fingerprint / safety number | SHA-256 over both identity public keys / over both parties' fingerprints |
| Handshake | X3DH: signed prekey + one-time prekey, 4 ECDH outputs (3 if prekeys run out), HKDF-SHA256 |
| Ratchet | Double Ratchet per Signal's spec: `KDF_RK` = HKDF-SHA256, `KDF_CK` = HMAC-SHA256, `MAX_SKIP` = 50 |
| Message encryption | AES-256-GCM; key and IV derived from the single-use message key |
| Identity binding | AD = both fingerprints, plus the ratchet header, authenticated on every message |
| Metadata | Optional length padding to 64-byte blocks |

Every decrypt works on a copy of the session state and only commits on success, so a forged or corrupted message can't damage a session.

## Getting started

Requires Node.js 20.9+ and a modern browser.

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

### Two devices on the same Wi-Fi

```bash
npm run lan
```

This prints `https://<your-ip>:3443` addresses. Open one on both devices. Browsers only enable Web Crypto on secure pages, so a phone opening plain `http://192.168.x.x` gets no crypto; `npm run lan` makes a self-signed certificate for this machine's network addresses (in `certificates/`, gitignored) and serves over HTTPS. Each device shows a certificate warning once: choose Advanced → Proceed.

Next.js allows one dev server per project folder, so stop `npm run dev` before running `npm run lan`. If the other device can't connect, check that both are on the same network and that no firewall blocks port 3443.

### Deploying to Vercel

Chat Mode and Key Gen run entirely in the browser. Two Devices needs a shared database, because Vercel can answer each request from a different instance.

1. Import the repository into Vercel (or run `npx vercel`).
2. In the project's **Storage** tab, add **Upstash Redis** from the Marketplace and connect it to the project. This sets `KV_REST_API_URL` and `KV_REST_API_TOKEN`.
3. Redeploy, so the new variables take effect.

`UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` work too. Without either pair the relay uses memory, which is what `npm run dev` and `npm run lan` do. Rooms expire after 6 hours of inactivity. Each open chat tab polls once a second and uses database commands while it does, so close tabs when you're done.

## Scripts

```bash
npm run dev    # Development server
npm run lan    # HTTPS dev server reachable from other devices on the Wi-Fi
npm run build  # Production build
npm run start  # Serve the production build
npm run lint   # TypeScript type check
npm test       # Protocol unit tests (node:test via tsx)
```

The test suite (`tests/protocol.test.ts`) covers the PLAN.md test plan and more: identity certificates, signed-prekey tampering, matching X3DH secrets, one-time prekey consumption and replay, HKDF separation, two-way messaging with DH ratchet steps, ciphertext/header/AD tampering leaving state intact, out-of-order delivery, padding, forward secrecy and healing after compromise, key-change detection, and first-contact MITM detection via safety numbers.

## Report and presentation

- `docs/report/report.tex` and `report.pdf`: IEEE-format project report with flow diagrams (TikZ). Rebuild with `latexmk -pdf report.tex` from `docs/report/`.
- `docs/presentation/Cipher_in_Motion.pptx`: teaching deck that follows one running example ("Meet at the lab at 6.") through every protocol step. `build_deck.py` regenerates it from the department template: `python build_deck.py <template.pptx> <out.pptx>` (needs `python-pptx`).

## Project structure

```text
.
|-- app/
|   |-- globals.css          # Terminal-inspired styling
|   |-- layout.tsx
|   `-- page.tsx             # Mode selector
|-- components/
|   |-- ChatMode.tsx         # Two-party messenger + attack lab (one screen)
|   |-- TwoDeviceMode.tsx    # Real chat between two devices via the relay
|   |-- explain.tsx          # Plain-language "what just happened" narration
|   |-- KeyGenMode.tsx       # Protocol trace debugger
|   `-- ui.tsx               # Shared panels, metrics, badges
|-- lib/protocol/
|   |-- primitives.ts        # Web Crypto wrappers, padding
|   |-- identity.ts          # Identity keys, fingerprints, safety numbers
|   |-- x3dh.ts              # Prekeys and the X3DH handshake
|   |-- ratchet.ts           # Double Ratchet, skipped keys, compromise model
|   |-- device.ts            # Per-user device, sessions, TOFU, prekey server
|   |-- wire.ts              # JSON encoding of bundles and envelopes for the relay
|   |-- walkthrough.ts       # Runs the protocol once for Key Gen mode
|   `-- trace.ts             # Trace and key-event types
|-- lib/relay/store.ts       # Relay logic: bundles, mailboxes, server log
|-- lib/relay/storage.ts     # Where rooms are kept: memory, or Upstash Redis
|-- app/api/relay/route.ts   # Relay HTTP API used by Two Devices
|-- scripts/lan.mjs          # Self-signed cert + HTTPS dev server for the LAN
|-- tests/protocol.test.ts
|-- tests/relay.test.ts
|-- literature_survey.md
`-- How_Secure_is_TextSecure.pdf
```

## From the literature to the code

| Survey finding | Where it lives |
| --- | --- |
| Prekeys let a recipient be offline (Frosch et al.; fixes Shen's online-only handshake) | `x3dh.ts`, `PreKeyServer` in `device.ts` |
| Ephemeral keys alone allow MITM; the handshake must be authenticated (SAKTI) | Signed prekeys + identity certificate, `initiateX3dh` |
| Bind both identities into the MAC to stop unknown key-share (Frosch et al.) | `associatedData` in `x3dh.ts`, used as AEAD AD |
| Trust establishment is its own problem (Unger et al. SoK) | TOFU pinning, safety numbers, key-change blocking |
| Ratcheting matters in deployed apps (Onik et al.; Afreen & Ivaturi) | `ratchet.ts` |
| Forward security by erasing old keys (Canetti, Halevi & Katz) | Message keys, ephemeral keys and one-time prekeys erased after use |
| Late messages break time-based erasure (Canetti et al.; Green & Miers) | Skipped-key store with `MAX_SKIP` |
| Encryption doesn't hide traffic patterns (Afzal et al.) | Length padding toggle, wire-size display |
| Use standard primitives (Adebayo; SAKTI's custom cipher as counter-example) | Web Crypto only: ECDH, ECDSA, HKDF, HMAC, AES-GCM |

## Limitations and future work

- Keys live in memory: reloading a page creates a new device. Run locally, the relay is in memory too and forgets everything when the server restarts. There's no account system or persistent key store.
- Two Devices uses polling (once a second), and only Alice can send the first message, which avoids two simultaneous handshakes.
- Private keys are created extractable only so the UI can preview what gets erased; "erasure" drops references and zeroes buffers, which JavaScript can't strictly guarantee.
- P-256 rather than X25519/Ed25519, so it is not wire-compatible with Signal.
- Signed prekeys are never rotated, and there's no one-time prekey replenishment.
- Padding hides length, not timing or message count.
- Not implemented from the survey's advanced layer: puncturable encryption (Green & Miers; Wei et al.), MLS group messaging, post-quantum hybrid key exchange (PQXDH).

## License

No license has been specified. Unless a license is added, all rights remain with the repository owner.
