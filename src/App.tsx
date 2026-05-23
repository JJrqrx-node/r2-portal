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
    // Bridge tab: open to every signed-in R-Squared user as of v0.1.
    // The BridgePanel still requires a signed-in session (`!!session`) so
    // EES /settings never fires from logged-out browsers, but there is no
    // longer an account-name allowlist. Users see an `alpha` label on the
    // tab and the same risk disclosure on first interaction.
    const bridgeEnabled = !!session?.name;
    const [activeTab, setActiveTab] = useState<"wallet" | "trade" | "bridge">(
        "wallet"
    );
    const [tradePrefill, setTradePrefill] = useState<TradeFormPrefill | null>(null);

    const locked = !session;

    const tabClass = (active: boolean) =>
        active
            ? "text-text-primary border-b-2 border-accent-primary pb-[14px] -mb-[14px] px-1 text-[13px] font-medium tracking-wide transition-colors duration-fast"
            : "text-text-secondary hover:text-text-primary border-b-2 border-transparent pb-[14px] -mb-[14px] px-1 text-[13px] font-medium tracking-wide transition-colors duration-fast";

    return (
        <div className="min-h-screen flex flex-col bg-bg-base text-text-primary">
            <header className="border-b border-bg-border bg-bg-panel">
                <div className="px-6 h-14 flex items-center justify-between gap-6">
                    <div className="flex items-center gap-3 select-none">
                        <svg
                            viewBox="0 0 240 48"
                            width="110"
                            height="22"
                            role="img"
                            aria-label="R2DEX"
                            className="shrink-0"
                        >
                            <text
                                x="0"
                                y="36"
                                fontFamily="Inter, system-ui, sans-serif"
                                fontWeight={700}
                                fontSize={32}
                                letterSpacing="-0.02em"
                                fill="#e6e8ec"
                            >
                                R
                            </text>
                            <text
                                x="22"
                                y="20"
                                fontFamily="Inter, system-ui, sans-serif"
                                fontWeight={700}
                                fontSize={14}
                                fill="#e6e8ec"
                            >
                                2
                            </text>
                            <rect
                                x="38"
                                y="14"
                                width="2"
                                height="24"
                                fill="#10b981"
                            />
                            <text
                                x="50"
                                y="34"
                                fontFamily="Inter, system-ui, sans-serif"
                                fontWeight={500}
                                fontSize={22}
                                letterSpacing="0.04em"
                                fill="#e6e8ec"
                            >
                                DEX
                            </text>
                        </svg>
                        <div className="hidden sm:block text-[10px] uppercase tracking-[0.14em] text-text-muted border-l border-bg-border pl-3 leading-none">
                            R-Squared Network
                        </div>
                    </div>
                    <nav className="flex items-center gap-6">
                        <button
                            onClick={() => setActiveTab("wallet")}
                            className={tabClass(activeTab === "wallet")}
                        >
                            Wallet
                        </button>
                        <button
                            onClick={() => setActiveTab("trade")}
                            className={tabClass(activeTab === "trade")}
                        >
                            Trade
                        </button>
                        {bridgeEnabled && (
                            <button
                                onClick={() => setActiveTab("bridge")}
                                className={tabClass(activeTab === "bridge")}
                            >
                                <span className="flex items-center gap-1.5">
                                    Bridge
                                    <span className="text-[9px] uppercase tracking-[0.12em] text-accent-warn font-semibold">
                                        Alpha
                                    </span>
                                </span>
                            </button>
                        )}
                        <button
                            onClick={() => setShowSettings(true)}
                            className="text-text-muted hover:text-text-primary transition-colors duration-fast w-8 h-8 inline-flex items-center justify-center rounded"
                            aria-label="Settings"
                        >
                            <svg
                                width="16"
                                height="16"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="1.6"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                aria-hidden="true"
                            >
                                <circle cx="12" cy="12" r="3" />
                                <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
                            </svg>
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
            ) : activeTab === "bridge" && bridgeEnabled ? (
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
