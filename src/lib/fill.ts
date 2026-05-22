// Book-walking helpers for the "Best fill for size" mode in TradeForm.
//
// Computes the actual fill a user would get if they swept the book at market
// for a given input size, returning:
//   - per-level breakdown (how much fills at each price)
//   - volume-weighted average price (VWAP) in USD per RQRX
//   - any leftover that the book cannot fulfil
//
// Native order-book conventions on R-Squared (verified against live fills):
//   - Each level has fields {price, base, quote}.
//   - price is in NATIVE units (RQRX per RQETH).
//   - base is RQRX size at that level, quote is RQETH size at that level.
//   - book.bids[] = SELLERS of RQRX (sorted cheapest USD first).
//   - book.asks[] = BUYERS of RQRX (sorted highest USD first).
//
// USD conversion:
//   USD/RQRX = (1 / native) * ethUsd
//
// For a BUY (acquiring RQRX):
//   - User pays in USD/RQETH; receives RQRX.
//   - We walk book.bids[0..] (the sellers, cheapest first) consuming up to
//     `base` RQRX at each level.
// For a SELL (offloading RQRX):
//   - User sells RQRX; receives USD/RQETH.
//   - We walk book.asks[0..] (the buyers, highest USD first) consuming up
//     to `base` RQRX at each level.

import BigNumber from "bignumber.js";
import type {OrderBookLevel} from "./chain";

export interface FillLevel {
    nativePrice: BigNumber;     // RQRX/RQETH at this level
    usdPrice: BigNumber;        // USD per RQRX at this level
    baseFilled: BigNumber;      // RQRX consumed from this level
    quoteFilled: BigNumber;     // RQETH consumed from this level
    usdValue: BigNumber;        // baseFilled * usdPrice (USD value of this slice)
}

export interface FillResult {
    levels: FillLevel[];        // per-level slices (top-down)
    baseFilled: BigNumber;      // total RQRX filled
    quoteFilled: BigNumber;     // total RQETH spent/received
    usdTotal: BigNumber;        // total USD spent/received
    vwapUsd: BigNumber | null;  // weighted-average USD/RQRX, null if nothing filled
    unfilledBase: BigNumber;    // RQRX shortfall (>0 if book ran out)
    crossed: boolean;           // true if book is crossed at the top
}

/**
 * Walk the book to fill `desiredBase` RQRX.
 *
 * @param levels    Side of the book to walk. Must be sorted "best-first":
 *                  asks ascending by native price, bids descending by native
 *                  price. (Matches what the chain returns.)
 * @param desiredBase  RQRX size the user wants to trade.
 * @param ethUsd    Current ETH/USD rate; required for USD conversion.
 */
export function computeFillForSize(
    levels: OrderBookLevel[],
    desiredBase: BigNumber,
    ethUsd: number
): FillResult {
    const out: FillLevel[] = [];
    let remaining = BigNumber.max(desiredBase, 0);
    let totalBase = new BigNumber(0);
    let totalQuote = new BigNumber(0);
    let totalUsd = new BigNumber(0);

    for (const l of levels) {
        if (remaining.lte(0)) break;
        const nativePrice = new BigNumber(l.price);
        const levelBase = new BigNumber(l.base);
        const levelQuote = new BigNumber(l.quote);
        if (nativePrice.lte(0) || levelBase.lte(0)) continue;

        const usdPrice = new BigNumber(1).div(nativePrice).times(ethUsd);

        const take = BigNumber.min(remaining, levelBase);
        // proportional RQETH consumed from this level
        const quoteTake = levelBase.gt(0)
            ? levelQuote.times(take).div(levelBase)
            : new BigNumber(0);
        const usdValue = take.times(usdPrice);

        out.push({
            nativePrice,
            usdPrice,
            baseFilled: take,
            quoteFilled: quoteTake,
            usdValue
        });

        totalBase = totalBase.plus(take);
        totalQuote = totalQuote.plus(quoteTake);
        totalUsd = totalUsd.plus(usdValue);
        remaining = remaining.minus(take);
    }

    const vwapUsd = totalBase.gt(0) ? totalUsd.div(totalBase) : null;

    return {
        levels: out,
        baseFilled: totalBase,
        quoteFilled: totalQuote,
        usdTotal: totalUsd,
        vwapUsd,
        unfilledBase: remaining,
        crossed: false  // caller fills this in by comparing asks[0] vs bids[0]
    };
}

/**
 * Determine if the top of the book is crossed for this pair.
 *
 * Real semantics on R-Squared:
 *   - book.bids[0] = cheapest SELLER of RQRX
 *   - book.asks[0] = highest-paying BUYER of RQRX
 *
 * Crossed means a buyer is offering >= what a seller demands, i.e.
 *   buyerUSD >= sellerUSD
 *   (1/askNative) * ethUsd >= (1/bidNative) * ethUsd
 *   1/askNative >= 1/bidNative
 *   askNative <= bidNative
 */
export function isBookCrossed(
    asks: OrderBookLevel[],
    bids: OrderBookLevel[]
): boolean {
    if (!asks.length || !bids.length) return false;
    const askNative = new BigNumber(asks[0].price);
    const bidNative = new BigNumber(bids[0].price);
    if (askNative.lte(0) || bidNative.lte(0)) return false;
    return askNative.lte(bidNative);
}
