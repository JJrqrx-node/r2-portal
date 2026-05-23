// Friendly translation for the verbose chain error blobs that come back from
// the R-Squared SDK. The native SDK throws strings like:
//
//   Execution error: Assert Exception: abo->get_balance() >= -delta:
//   Insufficient Balance: jj-test2's balance of 0 RQRX is less than required
//   0.86869 RQRX,"data":{"code":10,"name":"assert_exception", ... <large JSON dump>
//
// This module collapses common patterns down to one clean sentence and
// strips the trailing JSON payload that contains the full signed transaction.

export function formatChainError(raw: unknown): string {
    const text = raw instanceof Error ? raw.message : String(raw ?? "");
    if (!text) return "Unknown error";

    // Hard truncate: anything starting at the JSON dump is implementation noise.
    let trimmed = text;
    const jsonStart = trimmed.search(/,"data":\{|"trx":\{|"ref_block_num":/);
    if (jsonStart > 0) trimmed = trimmed.slice(0, jsonStart);
    // Drop trailing commas / quotes left over from the cut.
    trimmed = trimmed.replace(/[,"\s]+$/, "");

    // Common case: insufficient balance — pull account, amount, asset, required.
    const ins = trimmed.match(
        /Insufficient Balance:\s*([a-z0-9-]+)'s balance of ([\d.]+)\s*([A-Z]+)\s*is less than required\s*([\d.]+)\s*([A-Z]+)/i
    );
    if (ins) {
        const [, acct, have, , need, sym] = ins;
        const haveN = Number(have);
        // When have=0 and need is small (a fee), this is almost always
        // "you sent your entire balance with no room for the fee".
        if (haveN === 0) {
            return `Not enough ${sym} to cover the network fee (need ${need} ${sym}). Try sending a smaller amount so there's room for the fee.`;
        }
        return `Insufficient ${sym}: ${acct} has ${have} ${sym}, needs ${need} ${sym}.`;
    }

    // Common case: account not found.
    const noAcc = trimmed.match(
        /(?:unknown|not found|missing).*account[^.]*['"]([a-z0-9-]+)['"]/i
    );
    if (noAcc) {
        return `Account '${noAcc[1]}' not found on chain.`;
    }

    // Common case: locked / unauthorized.
    if (/missing\s+(active|owner)\s+auth/i.test(trimmed)) {
        return "Wallet is locked or the active key does not match. Unlock and retry.";
    }

    // Strip the leading "Execution error: Assert Exception:" preamble — it
    // adds noise without information.
    const cleaned = trimmed
        .replace(/^Execution error:\s*/i, "")
        .replace(/^Assert Exception:\s*/i, "")
        .replace(/^\s*abo->get_balance\(\)\s*>=\s*-delta:\s*/i, "")
        .trim();

    // Final truncation cap.
    if (cleaned.length > 240) return cleaned.slice(0, 237) + "…";
    return cleaned || "Transaction rejected by chain";
}
