/* X25519 (RFC 7748) — pure BigInt implementation.
 *
 * Why this exists: the previous panel generated a WARP "keypair" as two
 * independent random base64 strings. A WireGuard peer public key must be
 * the X25519 scalar multiplication of the private key; two unrelated
 * random keys can never authenticate, so those configs could never
 * connect. This module derives the public key properly.
 *
 * Works in browsers (classic script, window.MaximusX25519) and Node
 * (require / createRequire). No dependencies. BigInt is available in all
 * modern browsers and Node >= 10.4.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.MaximusX25519 = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var P = (1n << 255n) - 19n; // field prime 2^255 - 19
  var A24 = 121665n; // (486662 - 2) / 4

  function mod(n) {
    var r = n % P;
    return r < 0n ? r + P : r;
  }
  function add(a, b) { return mod(a + b); }
  function sub(a, b) { return mod(a - b); }
  function mul(a, b) { return mod(a * b); }
  function sqr(a) { return mod(a * a); }
  function inv(a) {
    // a^(p-2) mod p (Fermat)
    var e = P - 2n, result = 1n, base = mod(a);
    while (e > 0n) {
      if (e & 1n) result = mul(result, base);
      base = sqr(base);
      e >>= 1n;
    }
    return result;
  }
  function cswap(swap, a, b) {
    // constant-time-ish swap of two BigInts (swap is 0n or 1n)
    var mask = -swap;
    var d = (a ^ b) & mask;
    return [a ^ d, b ^ d];
  }

  function decodeU(bytes) {
    var n = 0n;
    for (var i = 0; i < 32; i++) n |= BigInt(bytes[i] & 0xff) << BigInt(8 * i);
    return n;
  }
  function decodeScalar(bytes) {
    var k = new Uint8Array(bytes);
    k[0] &= 248;
    k[31] &= 127;
    k[31] |= 64;
    return decodeU(k);
  }
  function encodeU(n) {
    var out = new Uint8Array(32);
    for (var i = 0; i < 32; i++) {
      out[i] = Number((n >> BigInt(8 * i)) & 0xffn);
    }
    return out;
  }

  /* Montgomery ladder, RFC 7748 section 5. Returns x-coordinate bytes. */
  function x25519(scalarBytes, uBytes) {
    if (scalarBytes.length !== 32 || uBytes.length !== 32) {
      throw new Error("x25519: scalar and u must be 32 bytes");
    }
    var k = decodeScalar(scalarBytes);
    var u = mod(decodeU(uBytes) & ((1n << 255n) - 1n)); // clear bit 255
    var x1 = u, x2 = 1n, z2 = 0n, x3 = u, z3 = 1n, swap = 0n;
    for (var t = 254; t >= 0; t--) {
      var kt = (k >> BigInt(t)) & 1n;
      var s = kt ^ swap;
      swap = kt;
      var pair = cswap(s, x2, x3); x2 = pair[0]; x3 = pair[1];
      pair = cswap(s, z2, z3); z2 = pair[0]; z3 = pair[1];
      var a = add(x2, z2), aa = sqr(a);
      var b = sub(x2, z2), bb = sqr(b);
      var e = sub(aa, bb);
      var c = add(x3, z3), d = sub(x3, z3);
      var da = mul(d, a), cb = mul(c, b);
      x3 = sqr(add(da, cb));
      z3 = mul(x1, sqr(sub(da, cb)));
      x2 = mul(aa, bb);
      z2 = mul(e, add(aa, mul(A24, e)));
    }
    pair = cswap(swap, x2, x3); x2 = pair[0];
    pair = cswap(swap, z2, z3); z2 = pair[0];
    return encodeU(mul(x2, inv(z2)));
  }

  function randomBytes(n) {
    var out = new Uint8Array(n);
    if (typeof crypto !== "undefined" && crypto.getRandomValues) {
      crypto.getRandomValues(out);
    } else if (typeof require === "function") {
      // Node fallback (only reached when global crypto is unavailable)
      var rb = require("crypto").randomBytes(n);
      out.set(rb);
    } else {
      throw new Error("x25519: no secure random source available");
    }
    return out;
  }

  function b64encode(bytes) {
    var bin = "";
    for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    if (typeof btoa === "function") return btoa(bin);
    return Buffer.from(bin, "binary").toString("base64");
  }
  function b64decode(b64) {
    var bin;
    if (typeof atob === "function") bin = atob(b64);
    else bin = Buffer.from(b64, "base64").toString("binary");
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function generateKeypair() {
    var priv = randomBytes(32);
    var pub = x25519(priv, encodeU(9n)); // base point u = 9
    return { privateKey: priv, publicKey: pub, privateKeyB64: b64encode(priv), publicKeyB64: b64encode(pub) };
  }

  return { x25519: x25519, generateKeypair: generateKeypair, b64encode: b64encode, b64decode: b64decode, encodeU: encodeU };
});
