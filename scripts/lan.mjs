#!/usr/bin/env node
/**
 * Serve the app to other devices on the same Wi-Fi.
 *
 * Browsers only allow Web Crypto (crypto.subtle) on secure pages: https://, or http://localhost.
 * A phone opening http://192.168.x.x would get no crypto at all, so this script makes a
 * self-signed certificate for this machine's network addresses and starts Next.js over HTTPS.
 * Each device shows a "not private" warning once; tap Advanced -> Proceed.
 *
 * Usage: npm run lan            (port 3443)
 *        PORT=4443 npm run lan
 */
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const port = process.env.PORT || "3443";
const certDir = join(root, "certificates");
const keyPath = join(certDir, "lan-key.pem");
const certPath = join(certDir, "lan-cert.pem");
const hostsPath = join(certDir, "lan-hosts.txt");

// Private IPv4 addresses only; skip Docker/VM bridges, which other devices can't reach.
const skip = /^(docker|br-|veth|virbr|vmnet|lo|tailscale|zt|utun)/;
const addresses = Object.entries(networkInterfaces())
  .filter(([name]) => !skip.test(name))
  .flatMap(([name, list]) => (list ?? []).map((info) => ({ name, ...info })))
  .filter((info) => info.family === "IPv4" && !info.internal)
  .filter((info) => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(info.address));

if (!addresses.length) {
  console.error("No Wi-Fi/LAN address found. Connect to a network and try again.");
  process.exit(1);
}

const hosts = ["localhost", "127.0.0.1", ...addresses.map((a) => a.address)];
const hostsKey = hosts.join(",");

const fresh = existsSync(keyPath) && existsSync(certPath) && existsSync(hostsPath) && readFileSync(hostsPath, "utf8") === hostsKey;
if (!fresh) {
  mkdirSync(certDir, { recursive: true });
  const san = hosts.map((h) => (/^\d/.test(h) ? `IP:${h}` : `DNS:${h}`)).join(",");
  console.log(`Making a self-signed certificate for ${hosts.join(", ")} ...`);
  try {
    execFileSync(
      "openssl",
      ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-sha256", "-days", "825",
        "-keyout", keyPath, "-out", certPath, "-subj", "/CN=Cipher in Motion (local demo)", "-addext", `subjectAltName=${san}`],
      { stdio: ["ignore", "ignore", "inherit"] }
    );
  } catch {
    console.error("Couldn't run openssl. Install it (it ships with most Linux and macOS systems) and try again.");
    process.exit(1);
  }
  writeFileSync(hostsPath, hostsKey);
}

const line = "-".repeat(64);
console.log(`\n${line}\n  Open one of these on BOTH devices (same Wi-Fi):\n`);
for (const a of addresses) console.log(`    https://${a.address}:${port}    (${a.name})`);
console.log(`\n  This computer can also use https://localhost:${port}`);
console.log("  First visit shows a security warning (self-signed certificate):");
console.log("  click Advanced -> Proceed. Then choose Two Devices.");
console.log(`${line}\n`);

const next = join(root, "node_modules", "next", "dist", "bin", "next");
const child = spawn(
  process.execPath,
  [next, "dev", "-H", "0.0.0.0", "-p", port, "--experimental-https",
    "--experimental-https-key", keyPath, "--experimental-https-cert", certPath],
  { cwd: root, stdio: "inherit", env: { ...process.env, LAN_HOSTS: addresses.map((a) => a.address).join(",") } }
);
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
child.on("exit", (code) => process.exit(code ?? 0));
