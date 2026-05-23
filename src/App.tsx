// Top-level layout. Three-column trading screen on large viewports:
//   left  — login/balances/orders stack
//   center — market header + chart + trade form
//   right — order book + recent trades
// Collapses to one column on narrow screens.

import {useState} from "react";
import {MarketHeader} from "./components/MarketHeader";
import {OrderBook} from "./components/OrderBook";
import {StatusBar} from "./components/StatusBar";
import {CandleChart} from "./components/CandleChart";
import {TradesPanel} from "./components/TradesPanel";
import {LoginPanel} from "./components/LoginPanel";
import {BalancesPanel} from "./components/BalancesPanel";
import {OpenOrdersPanel} from "./components/OpenOrdersPanel";
import {TradeForm, type TradeFormPrefill} from "./components/TradeForm";
import {SettingsPanel} from "./components/SettingsPanel";
import {WalletPanel} from "./components/WalletPanel";
import {BridgePanel} from "./components/BridgePanel";
import {TermsModal} from "./components/TermsModal";
import {WelcomePanel} from "./components/WelcomePanel";
import {useEthPrice} from "./hooks/useEthPrice";
import {useMarket} from "./hooks/useMarket";
import {useWallet} from "./hooks/useWallet";
import {useAccountData} from "./hooks/useAccountData";

export default function App() {
    const {snapshot, status, error} = useMarket("RQRX", "RQETH");
    const {price: ethUsd, error: ethError, lastUpdated} = useEthPrice();
    const {session} = useWallet();
    const {data: accountData} = useAccountData(session?.name ?? null);

    const [showSettings, setShowSettings] = useState(false);
    const [showTerms, setShowTerms] = useState(false);
    // Hidden bridge tab: enabled by ?bridge=1 in the URL (or localStorage
    // "r2:bridge:enabled"="1"). Stored in localStorage once the flag is seen
    // so users don't have to keep the query param.
    const bridgeEnabled = (() => {
        try {
            if (typeof window === "undefined") return false;
            const params = new URLSearchParams(window.location.search);
            if (params.get("bridge") === "1") {
                localStorage.setItem("r2:bridge:enabled", "1");
                return true;
            }
            if (params.get("bridge") === "0") {
                localStorage.removeItem("r2:bridge:enabled");
                return false;
            }
            return localStorage.getItem("r2:bridge:enabled") === "1";
        } catch {
            return false;
        }
    })();
    const [activeTab, setActiveTab] = useState<"wallet" | "trade" | "bridge">(
        "wallet"
    );
    const [tradePrefill, setTradePrefill] = useState<TradeFormPrefill | null>(null);

    const locked = !session;

    return (
        <div className="min-h-screen flex flex-col bg-bg-base text-text-primary">
            <header className="border-b border-bg-border bg-bg-panel">
                <div className="px-6 py-3 flex items-center justify-between flex-wrap gap-2">
                    <div className="flex items-center gap-3">
                        <div className="w-7 h-7 rounded-md bg-gradient-to-br from-accent-primary to-emerald-700 flex items-center justify-center font-bold text-bg-base text-sm leading-none">
                            <span>
                                R<sup className="text-[9px]">2</sup>
                            </span>
                        </div>
                        <div>
                            <div className="text-text-primary font-semibold leading-tight">
                                R2 DEX
                            </div>
                            <div className="text-text-muted text-[10px] uppercase tracking-wider">
                                Built by JJrqrx
                            </div>
                        </div>
                    </div>
                    <nav className="flex items-center gap-2 text-sm">
                        <button
                            onClick={() => setActiveTab("wallet")}
                            className={
                                activeTab === "wallet"
                                    ? "text-text-primary border-b-2 border-accent-primary pb-3 -mb-3 px-2"
                                    : "text-text-muted hover:text-text-primary px-2"
                            }
                        >
                            Wallet
                        </button>
                        <button
                            onClick={() => setActiveTab("trade")}
                            className={
                                activeTab === "trade"
                                    ? "text-text-primary border-b-2 border-accent-primary pb-3 -mb-3 px-2"
                                    : "text-text-muted hover:text-text-primary px-2"
                            }
                        >
                            Trade
                        </button>
                        {bridgeEnabled && (
                            <button
                                onClick={() => setActiveTab("bridge")}
                                className={
                                    activeTab === "bridge"
                                        ? "text-text-primary border-b-2 border-accent-primary pb-3 -mb-3 px-2"
                                        : "text-text-muted hover:text-text-primary px-2"
                                }
                            >
                                Bridge
                                <span className="ml-1 text-[9px] uppercase tracking-wider text-accent-primary">
                                    alpha
                                </span>
                            </button>
                        )}
                        <button
                            onClick={() => setShowSettings(true)}
                            className="text-text-muted hover:text-text-primary px-2"
                            aria-label="Settings"
                        >
                            ⚙
                        </button>
                    </nav>
                </div>
            </header>

            {activeTab === "trade" && (
                <MarketHeader snapshot={snapshot} ethUsd={ethUsd} />
            )}

            {activeTab === "wallet" ? (
                <main className="flex-1 px-6 py-6">
                    <div className="max-w-6xl mx-auto flex flex-col gap-4">
                        <WelcomePanel onOpenTerms={() => setShowTerms(true)} />
                        <LoginPanel />
                        <WalletPanel
                            accountData={accountData}
                            snapshot={snapshot}
                            ethUsd={ethUsd}
                            locked={locked}
                        />
                    </div>
                </main>
            ) : activeTab === "bridge" ? (
                <main className="flex-1 px-6 py-6">
                    <div className="max-w-6xl mx-auto flex flex-col gap-4">
                        <LoginPanel />
                        <BridgePanel />
                    </div>
                </main>
            ) : (
                <main className="flex-1 px-6 py-6 flex flex-col gap-4">
                    <WelcomePanel onOpenTerms={() => setShowTerms(true)} />
                    <div className="grid gap-4 grid-cols-1 xl:grid-cols-[300px_1fr_360px]">
                    <div className="flex flex-col gap-4 order-2 xl:order-1">
                        <LoginPanel />
                        <BalancesPanel
                            accountData={accountData}
                            snapshot={snapshot}
                            ethUsd={ethUsd}
                            locked={locked}
                        />
                        <OpenOrdersPanel
                            accountData={accountData}
                            snapshot={snapshot}
                            ethUsd={ethUsd}
                            locked={locked}
                        />
                    </div>

                    <div className="flex flex-col gap-4 order-1 xl:order-2 min-w-0">
                        <CandleChart
                            base={snapshot?.base ?? null}
                            quote={snapshot?.quote ?? null}
                            ethUsd={ethUsd}
                        />
                        <TradeForm
                            snapshot={snapshot}
                            accountData={accountData}
                            ethUsd={ethUsd}
                            locked={locked}
                            prefill={tradePrefill}
                        />
                    </div>

                    <div className="flex flex-col gap-4 order-3">
                        <OrderBook
                            snapshot={snapshot}
                            ethUsd={ethUsd}
                            onFill={(p) => {
                                setActiveTab("trade");
                                setTradePrefill({...p, nonce: Date.now()});
                            }}
                        />
                        <TradesPanel snapshot={snapshot} ethUsd={ethUsd} />
                    </div>
                    </div>
                </main>
            )}

            {error && (
                <div className="px-6 py-2 bg-accent-ask/10 border-t border-accent-ask/30 text-accent-ask text-sm font-mono">
                    {error}
                </div>
            )}

            <StatusBar
                status={status}
                ethUsd={ethUsd}
                ethError={ethError}
                lastUpdated={lastUpdated}
            />

            <SettingsPanel
                open={showSettings}
                onClose={() => setShowSettings(false)}
            />
            <TermsModal
                open={showTerms}
                mode="view"
                onClose={() => setShowTerms(false)}
            />
            <footer className="border-t border-bg-border bg-bg-panel px-6 py-2 text-[10px] text-text-muted flex items-center justify-between flex-wrap gap-2">
                <div>
                    R2 DEX — independent interface to the R-Squared chain. Not
                    a custodian. Self-custody only.
                </div>
                <div className="flex items-center gap-3">
                    <button
                        onClick={() => setShowTerms(true)}
                        className="hover:text-text-primary"
                    >
                        Terms &amp; Risk
                    </button>
                    <a
                        href="https://portal.rsquared.digital/deposit/new"
                        target="_blank"
                        rel="noreferrer"
                        className="hover:text-text-primary"
                    >
                        Official Bridge
                    </a>
                </div>
            </footer>
        </div>
    );
}
