import fs from "node:fs";
import {Aes, PrivateKey, key as keyUtils} from "@r-squared/rsquared-js";
import lzma from "lzma/src/lzma-min.js";

// Load existing keys.json
const k = JSON.parse(fs.readFileSync("/home/user/workspace/eternal-test-1/keys.json", "utf-8"));
const normalized = k.normalized_brainkey;
const active = PrivateKey.fromWif(k.active.wif);
const owner = PrivateKey.fromWif(k.owner.wif);
const password = "eternal-test-1-password";

// Match rsquared/portal/app/stores/WalletDb.js#validatePassword pattern:
// password is treated as a "brain key" via PrivateKey.fromSeed, then its public key matches password_pubkey
const password_priv = PrivateKey.fromSeed(password);
const password_pub_str = password_priv.toPublicKey().toPublicKeyString();
console.error("password_pub:", password_pub_str);

// Derive a master encryption key from another random 32-byte seed
import crypto from "node:crypto";
const master_seed_buf = crypto.randomBytes(32);
const master_aes = Aes.fromSeed(master_seed_buf);
const password_aes = Aes.fromSeed(password);

// encryption_key = password_aes encrypts a buffer; use encrypt (Buffer→Buffer)
// Looking at Aes.encrypt: takes Buffer, returns Buffer of ciphertext
// But the wallet schema needs a HEX string. So use encryptToHex which handles both string and Buffer per the code we just saw.
// Wait — the trace says it does plaintext = Buffer.from(plaintext, "binary") if string, then encryptHex(plaintext.toString("hex"))
// The error was from a Buffer being passed (which has .toString) — should work. Let me try a different path: encrypt + toString("hex")
const encryption_key_buf = password_aes.encrypt(master_seed_buf);
const encryption_key_hex = encryption_key_buf.toString("hex");
console.error("encryption_key_hex len:", encryption_key_hex.length);

const encrypted_brainkey_buf = master_aes.encrypt(Buffer.from(normalized, "utf-8"));
const encrypted_brainkey_hex = encrypted_brainkey_buf.toString("hex");

const wallet_object = [{
  wallet: [{
    public_name: "default",
    password_pubkey: password_pub_str,
    encryption_key: encryption_key_hex,
    encrypted_brainkey: encrypted_brainkey_hex,
    brainkey_pubkey: keyUtils.get_brainPrivateKey(normalized, 0).toPublicKey().toPublicKeyString(),
    brainkey_sequence: 0,
    brainkey_backup_date: new Date().toISOString(),
    chain_id: "a89f8a1cd2a699e5c521b87cc6210198ed0aad9e2a483322c6db2c391b278f64",
    backup_date: new Date().toISOString(),
  }],
  linked_accounts: [{
    name: "eternal-test-1",
    chainId: "a89f8a1cd2a699e5c521b87cc6210198ed0aad9e2a483322c6db2c391b278f64",
  }],
  private_keys: [
    { encrypted_key: master_aes.encrypt(active.toBuffer()).toString("hex"), pubkey: active.toPublicKey().toPublicKeyString(), brainkey_sequence: 0 },
    { encrypted_key: master_aes.encrypt(owner.toBuffer()).toString("hex"), pubkey: owner.toPublicKey().toPublicKeyString(), brainkey_sequence: 1 },
  ],
}];

const json = JSON.stringify(wallet_object);
console.error("wallet json bytes:", Buffer.byteLength(json));
const compressed = lzma.compress(json, 1);
const payloadBytes = Buffer.from(compressed);
console.error("lzma bytes:", payloadBytes.length);

const onetime_priv = PrivateKey.fromSeed("" + Date.now() + Math.random() + crypto.randomBytes(16).toString("hex"));
const onetime_pub = onetime_priv.toPublicKey();
const password_pub_pk = password_priv.toPublicKey();

const ciphertext = Aes.encrypt_with_checksum(onetime_priv, password_pub_pk, null, payloadBytes);
console.error("ciphertext bytes:", ciphertext.length, "type:", ciphertext.constructor.name);

const onetime_pub_buf = onetime_pub.toBuffer(); // 33 bytes
console.error("onetime_pub bytes:", onetime_pub_buf.length);
const binBuffer = Buffer.concat([onetime_pub_buf, Buffer.from(ciphertext)]);

fs.writeFileSync("/home/user/workspace/eternal-test-1/eternal-test-1.bin", binBuffer);
console.error("wrote .bin size:", binBuffer.length);
console.log("OK");
