// Bridge secret + hashlock primitives.
//
// The bridge HTLC pairs an Ethereum HTLC and an R-Squared HTLC by the same
// SHA-256(secret) hashlock. The secret ("preimage") must be revealed on chain
// to redeem either side. If we lose the secret with an open HTLC, funds are
// locked until the timelock expires and a refund is callable.
//
// We generate a cryptographically random 32-byte preimage. Hashlock is
// SHA-256(preimage). For interoperability with the official EES backend we
// also expose hex representations of both.

const PREIMAGE_BYTES = 32;

export interface SecretPair {
    /** Random preimage as raw bytes. */
    preimage: Uint8Array;
    /** Hex encoding of preimage (no 0x prefix). */
    preimageHex: string;
    /** SHA-256 hash of preimage as raw bytes (32). */
    hashlock: Uint8Array;
    /** Hex encoding of hashlock (no 0x prefix). */
    hashlockHex: string;
}

function toHex(buf: Uint8Array): string {
    let s = "";
    for (let i = 0; i < buf.length; i++) {
        s += buf[i].toString(16).padStart(2, "0");
    }
    return s;
}

export function fromHex(hex: string): Uint8Array {
    const clean = hex.startsWith("0x") ? hex.slice(2) : hex;
    if (clean.length % 2 !== 0) throw new Error("Invalid hex length");
    const out = new Uint8Array(clean.length / 2);
    for (let i = 0; i < out.length; i++) {
        const byte = parseInt(clean.substr(i * 2, 2), 16);
        if (Number.isNaN(byte)) throw new Error("Invalid hex character");
        out[i] = byte;
    }
    return out;
}

export async function sha256(data: Uint8Array): Promise<Uint8Array> {
    const buf = await crypto.subtle.digest("SHA-256", data as BufferSource);
    return new Uint8Array(buf);
}

export async function generateSecret(): Promise<SecretPair> {
    const preimage = crypto.getRandomValues(new Uint8Array(PREIMAGE_BYTES));
    const hashlock = await sha256(preimage);
    return {
        preimage,
        preimageHex: toHex(preimage),
        hashlock,
        hashlockHex: toHex(hashlock)
    };
}

export async function deriveHashlock(
    preimageHex: string
): Promise<{hashlock: Uint8Array; hashlockHex: string}> {
    const preimage = fromHex(preimageHex);
    const hashlock = await sha256(preimage);
    return {hashlock, hashlockHex: toHex(hashlock)};
}
