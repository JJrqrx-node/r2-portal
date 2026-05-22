// Terms of Service / risk disclosure. Two modes:
//   - "view": informational, shown from the footer link
//   - "ack": gates a destructive/irreversible action (signup); requires
//     the user to tick the acknowledgement before they can continue
//
// Acknowledgement is persisted in localStorage so the user does not get
// re-prompted on every signup attempt after the first acceptance.

import {useEffect, useState} from "react";

const ACK_KEY = "r2dex:terms-ack-v1";

export function hasAcceptedTerms(): boolean {
    try {
        return localStorage.getItem(ACK_KEY) === "1";
    } catch {
        return false;
    }
}

function setAcceptedTerms() {
    try {
        localStorage.setItem(ACK_KEY, "1");
    } catch {
        // ignore storage errors (private mode etc.)
    }
}

interface TermsModalProps {
    open: boolean;
    mode: "view" | "ack";
    onClose: () => void;
    onAccept?: () => void;
}

export function TermsModal({open, mode, onClose, onAccept}: TermsModalProps) {
    const [checked, setChecked] = useState(false);

    useEffect(() => {
        if (!open) setChecked(false);
    }, [open]);

    if (!open) return null;

    return (
        <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
            onClick={onClose}
        >
            <div
                className="bg-bg-panel border border-bg-border rounded-lg max-w-2xl w-full max-h-[85vh] overflow-y-auto"
                onClick={(e) => e.stopPropagation()}
            >
                <div className="sticky top-0 bg-bg-panel border-b border-bg-border px-6 py-4 flex items-center justify-between">
                    <h2 className="text-text-primary font-semibold">
                        Terms of Use &amp; Risk Disclosure
                    </h2>
                    <button
                        onClick={onClose}
                        className="text-text-muted hover:text-text-primary text-xl leading-none"
                        aria-label="Close"
                    >
                        ×
                    </button>
                </div>

                <div className="px-6 py-5 text-sm text-text-secondary space-y-4">
                    <p className="text-text-muted text-xs uppercase tracking-wider">
                        Last updated: May 2026
                    </p>

                    <section>
                        <h3 className="text-text-primary font-semibold mb-1">
                            1. What R2 DEX Is
                        </h3>
                        <p>
                            R2 DEX is an independent, open-source front-end
                            interface to the public R-Squared blockchain. It is
                            not a custodian, broker, exchange, or financial
                            institution. It does not hold your funds, take
                            orders on your behalf, or operate any matching
                            engine. All trading and balance state lives on the
                            R-Squared chain.
                        </p>
                    </section>

                    <section>
                        <h3 className="text-text-primary font-semibold mb-1">
                            2. Self-Custody and the Brain Key
                        </h3>
                        <p>
                            When you create an account through this portal, a
                            brain key (a 16-word phrase) is generated locally
                            in your browser. From that phrase your owner,
                            active and memo keys are derived. The brain key is
                            the only way to recover your account. Lose it and
                            your funds are unrecoverable. No party — including
                            the operator of this portal — can recover, reset,
                            or replace your keys.
                        </p>
                        <p className="mt-2">
                            Write your brain key down on paper, store it
                            offline, and never paste it into any website,
                            chat, email, screenshot, cloud note, or AI
                            assistant. Anyone with your brain key can drain
                            your account.
                        </p>
                    </section>

                    <section>
                        <h3 className="text-text-primary font-semibold mb-1">
                            3. Trading and Market Risk
                        </h3>
                        <p>
                            Cryptocurrency trading is high-risk and may result
                            in the total loss of funds. Markets on this venue
                            may be thinly traded, illiquid, or subject to
                            sudden price moves. Order execution depends on
                            third-party blockchain nodes; latency, downtime,
                            or chain congestion may cause orders to fill
                            poorly or not at all.
                        </p>
                    </section>

                    <section>
                        <h3 className="text-text-primary font-semibold mb-1">
                            4. Bridge Operations
                        </h3>
                        <p>
                            The R-Squared bridge is operated by R-Squared, not
                            by R2 DEX. Deposits and withdrawals are subject to
                            its rules, fees, confirmation requirements and
                            availability. R2 DEX merely links to the official
                            bridge interface and is not responsible for funds
                            in transit.
                        </p>
                    </section>

                    <section>
                        <h3 className="text-text-primary font-semibold mb-1">
                            5. Tax and Legal Responsibility
                        </h3>
                        <p>
                            You are solely responsible for determining whether
                            your use of R2 DEX is legal in your jurisdiction,
                            and for reporting and paying any applicable taxes
                            on your activity. Nothing on this site is legal,
                            tax, financial, or investment advice.
                        </p>
                    </section>

                    <section>
                        <h3 className="text-text-primary font-semibold mb-1">
                            6. No Warranty
                        </h3>
                        <p>
                            R2 DEX is provided strictly &ldquo;as is&rdquo;
                            without warranty of any kind, express or implied.
                            The operator disclaims all liability for any
                            direct, indirect, incidental, consequential, or
                            exemplary damages arising from use of the
                            interface, including but not limited to lost
                            funds, missed trades, software bugs, chain
                            forks, or third-party outages.
                        </p>
                    </section>

                    <section>
                        <h3 className="text-text-primary font-semibold mb-1">
                            7. Prohibited Use
                        </h3>
                        <p>
                            You agree not to use R2 DEX for unlawful purposes,
                            including money laundering, sanctions evasion, or
                            funding of illegal activity. Access from
                            jurisdictions where such use is prohibited is at
                            your own risk.
                        </p>
                    </section>

                    <section>
                        <h3 className="text-text-primary font-semibold mb-1">
                            8. Changes
                        </h3>
                        <p>
                            These terms may be updated. Continued use of the
                            portal after a material change constitutes
                            acceptance of the updated terms.
                        </p>
                    </section>
                </div>

                {mode === "ack" && (
                    <div className="sticky bottom-0 bg-bg-panel border-t border-bg-border px-6 py-4 flex flex-col gap-3">
                        <label className="flex items-start gap-2 text-sm text-text-secondary cursor-pointer">
                            <input
                                type="checkbox"
                                checked={checked}
                                onChange={(e) => setChecked(e.target.checked)}
                                className="mt-1 accent-emerald-500"
                            />
                            <span>
                                I have read and accept these terms. I
                                understand the brain key is the only way to
                                recover my account and that R2 DEX cannot
                                recover lost keys.
                            </span>
                        </label>
                        <div className="flex justify-end gap-2">
                            <button
                                onClick={onClose}
                                className="px-3 py-1.5 text-sm text-text-muted hover:text-text-primary"
                            >
                                Cancel
                            </button>
                            <button
                                disabled={!checked}
                                onClick={() => {
                                    setAcceptedTerms();
                                    onAccept?.();
                                    onClose();
                                }}
                                className="px-4 py-1.5 text-sm rounded-md bg-accent-primary text-bg-base font-semibold disabled:opacity-40 disabled:cursor-not-allowed hover:bg-emerald-400"
                            >
                                Accept &amp; Continue
                            </button>
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
}
