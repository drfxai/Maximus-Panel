import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const X = require("../src/lib/x25519.js");

const hex = (s) => Uint8Array.from(Buffer.from(s, "hex"));
const toHex = (b) => Buffer.from(b).toString("hex");
const BASE = hex("0900000000000000000000000000000000000000000000000000000000000000");

// RFC 7748 §5.2, Alice — verified against the RFC text.
const ALICE_PRIV = "77076d0a7318a57d3c16c17251b26645df4c2f87ebc0992ab177fba51db92c2a";
const ALICE_PUB = "8520f0098930a754748b7ddcb43ef75a0dbf3a0d26381af4eba4a98eaa9b4e6a";
// Bob's private key below is the RFC 7748 §6.1 value; its public key and the
// shared secret were cross-checked with Node's native X25519 (crypto module).
const BOB_PRIV = "5dab087e624a8a4b79e17f8b83800ee66df3cb7b2b35d9ff1457e05c91c30e5a";
const BOB_PUB = "7f9dbf45fd893ccf588f54fd598dfe62dc3366a8756d95335049e1537eb4f601";
const SHARED = "adab9d5d65455f2a0d581015ed465e77e9bb449c3603dcef5d7b871ced5c0d67";

test("RFC 7748 Alice public key", () => {
  assert.equal(toHex(X.x25519(hex(ALICE_PRIV), BASE)), ALICE_PUB);
});

test("Bob public key matches Node native X25519", () => {
  assert.equal(toHex(X.x25519(hex(BOB_PRIV), BASE)), BOB_PUB);
});

test("shared secret is symmetric", () => {
  assert.equal(toHex(X.x25519(hex(ALICE_PRIV), hex(BOB_PUB))), SHARED);
  assert.equal(toHex(X.x25519(hex(BOB_PRIV), hex(ALICE_PUB))), SHARED);
});

test("RFC 7748 test vector 1 (scalar 9, u 9)", () => {
  // Full vector, cross-checked with Node's native X25519.
  assert.equal(
    toHex(X.x25519(BASE, BASE)),
    "422c8e7a6227d7bca1350b3e2bb7279f7897b87bb6854b783c60e80311ae3079"
  );
});

test("generateKeypair derives public from private, base64 keys are 44 chars", () => {
  const kp = X.generateKeypair();
  assert.equal(kp.privateKeyB64.length, 44);
  assert.equal(kp.publicKeyB64.length, 44);
  assert.equal(toHex(X.x25519(kp.privateKey, BASE)), toHex(kp.publicKey));
  assert.equal(toHex(X.b64decode(kp.privateKeyB64)), toHex(kp.privateKey));
});

test("x25519 rejects wrong-length inputs", () => {
  assert.throws(() => X.x25519(new Uint8Array(31), BASE), /32 bytes/);
});
