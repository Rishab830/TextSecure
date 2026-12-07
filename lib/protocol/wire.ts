import type { Envelope, StoredBundle, UserId } from "./device";
import type { PublicIdentity } from "./identity";
import { base64ToBytes, bytesToBase64 } from "./primitives";
import type { Header } from "./ratchet";
import type { PreKeyBundle, PreKeyHeader } from "./x3dh";

/**
 * JSON forms of what travels between two real devices through the relay. Everything here is
 * public: keys, signatures, headers and ciphertext. No private key or plaintext is ever encoded.
 */

export type WireIdentity = { signingPublic: string; agreementPublic: string; agreementSignature: string };

export type WireStoredBundle = {
  owner: UserId;
  identity: WireIdentity;
  signedPreKey: { id: number; publicBytes: string; signature: string };
  oneTimePreKeys: { id: number; publicBytes: string }[];
};

export type WireFetchedBundle = {
  owner: UserId;
  identity: WireIdentity;
  signedPreKey: { id: number; publicBytes: string; signature: string };
  oneTimePreKey: { id: number; publicBytes: string } | null;
};

export type WirePreKeyHeader = {
  identity: WireIdentity;
  ephemeralPublic: string;
  signedPreKeyId: number;
  oneTimePreKeyId: number | null;
};

/** The plaintext length is deliberately left out: the relay must not learn it. */
export type WireEnvelope = {
  id: string;
  from: UserId;
  to: UserId;
  preKey: WirePreKeyHeader | null;
  header: Header;
  ciphertext: string;
  wireBytes: number;
};

const b64 = bytesToBase64;
const bytes = base64ToBytes;

const identityToWire = (identity: PublicIdentity): WireIdentity => ({
  signingPublic: b64(identity.signingPublic),
  agreementPublic: b64(identity.agreementPublic),
  agreementSignature: b64(identity.agreementSignature)
});

const identityFromWire = (identity: WireIdentity): PublicIdentity => ({
  signingPublic: bytes(identity.signingPublic),
  agreementPublic: bytes(identity.agreementPublic),
  agreementSignature: bytes(identity.agreementSignature)
});

export function bundleToWire(bundle: StoredBundle): WireStoredBundle {
  return {
    owner: bundle.owner,
    identity: identityToWire(bundle.identity),
    signedPreKey: {
      id: bundle.signedPreKey.id,
      publicBytes: b64(bundle.signedPreKey.publicBytes),
      signature: b64(bundle.signedPreKey.signature)
    },
    oneTimePreKeys: bundle.oneTimePreKeys.map((key) => ({ id: key.id, publicBytes: b64(key.publicBytes) }))
  };
}

export function fetchedBundleFromWire(wire: WireFetchedBundle): { bundle: PreKeyBundle; owner: UserId } {
  return {
    owner: wire.owner,
    bundle: {
      identity: identityFromWire(wire.identity),
      signedPreKey: {
        id: wire.signedPreKey.id,
        publicBytes: bytes(wire.signedPreKey.publicBytes),
        signature: bytes(wire.signedPreKey.signature)
      },
      oneTimePreKey: wire.oneTimePreKey
        ? { id: wire.oneTimePreKey.id, publicBytes: bytes(wire.oneTimePreKey.publicBytes) }
        : null
    }
  };
}

const preKeyToWire = (header: PreKeyHeader): WirePreKeyHeader => ({
  identity: identityToWire(header.identity),
  ephemeralPublic: b64(header.ephemeralPublic),
  signedPreKeyId: header.signedPreKeyId,
  oneTimePreKeyId: header.oneTimePreKeyId
});

const preKeyFromWire = (header: WirePreKeyHeader): PreKeyHeader => ({
  identity: identityFromWire(header.identity),
  ephemeralPublic: bytes(header.ephemeralPublic),
  signedPreKeyId: header.signedPreKeyId,
  oneTimePreKeyId: header.oneTimePreKeyId
});

export function envelopeToWire(envelope: Envelope): WireEnvelope {
  return {
    id: envelope.id,
    from: envelope.from,
    to: envelope.to,
    preKey: envelope.preKey ? preKeyToWire(envelope.preKey) : null,
    header: envelope.header,
    ciphertext: b64(envelope.ciphertext),
    wireBytes: envelope.wireBytes
  };
}

export function envelopeFromWire(wire: WireEnvelope, deliverTo: UserId): Envelope {
  return {
    id: wire.id,
    from: wire.from,
    to: wire.to,
    deliverTo,
    preKey: wire.preKey ? preKeyFromWire(wire.preKey) : null,
    header: wire.header,
    ciphertext: bytes(wire.ciphertext),
    plaintextBytes: 0,
    wireBytes: wire.wireBytes
  };
}
