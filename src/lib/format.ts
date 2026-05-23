// Number formatting helpers. The chain returns prices as strings to preserve
// precision; we keep that discipline and only convert at display time.

import BigNumber from "bignumber.js";

BigNumber.config({DECIMAL_PLACES: 30, EXPONENTIAL_AT: 1e9});

export function fmtPrice(value: string | number, decimals = 8): string {
    const n = new BigNumber(value);
    if (n.isNaN()) return "—";
    return n.toFixed(decimals);
}

export function fmtAmount(value: string | number, decimals = 5): string {
    const n = new BigNumber(value);
    if (n.isNaN()) return "—";
    // group thousands on the integer part
    const [intPart, frac] = n.toFixed(decimals).split(".");
    const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    return frac ? `${grouped}.${frac}` : grouped;
}

export function fmtUSD(value: BigNumber.Value | null | undefined): string {
    if (value === null || value === undefined) return "—";
    const n = new BigNumber(value);
    if (n.isNaN()) return "—";
    const abs = n.abs();
    let decimals: number;
    if (abs.gte(1000)) decimals = 2;
    else if (abs.gte(1)) decimals = 2;
    else if (abs.gte(0.01)) decimals = 4;
    else decimals = 6;
    return `$${fmtAmount(n.toFixed(decimals), decimals)}`;
}

// USD formatter with a fixed decimal count. Use for table rows where we want
// consistent column width regardless of magnitude (e.g. trade rows, order book).
export function fmtUSDFixed(
    value: BigNumber.Value | null | undefined,
    decimals: number
): string {
    if (value === null || value === undefined) return "—";
    const n = new BigNumber(value);
    if (n.isNaN()) return "—";
    return `$${fmtAmount(n.toFixed(decimals), decimals)}`;
}

export function fmtPercent(value: string | number): string {
    const n = new BigNumber(value);
    if (n.isNaN()) return "—";
    const sign = n.gt(0) ? "+" : "";
    return `${sign}${n.toFixed(2)}%`;
}

// Convert a "ticker quote" amount string to USD given ETH/USD.
// In this market RQETH = wrapped ETH 1:1, so 1 RQETH == ethUsd dollars.
export function rqethToUsd(
    rqethAmount: BigNumber.Value,
    ethUsd: number | null
): BigNumber | null {
    if (ethUsd === null) return null;
    return new BigNumber(rqethAmount).times(ethUsd);
}
