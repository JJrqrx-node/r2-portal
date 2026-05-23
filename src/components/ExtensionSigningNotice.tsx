// Friendly notice shown when a user is signed in via the R2 Wallet
// extension and tries to reach a feature that requires local key signing.
//
// Phase 1: the dapp can read the chain but cannot sign trades, cancels, or
// bridge ops through the extension yet. Phase 2 will refactor every signing
// call site to build a transaction envelope and route it through
// `window.rsquared.signTransaction(envelope)` while the extension grows a
// generic transaction signer (it currently only handles transfer ops).
//
// Two variants:
//   - inline:  small chip-style hint shown below a form / action.
//   - block:   full-card variant used in place of an entire panel (Bridge).

export function ExtensionSigningNotice({
    feature,
    variant = "inline"
}: {
    feature: string;
    variant?: "inline" | "block";
}) {
    if (variant === "block") {
        return (
            <div className="bg-bg-panel border border-accent-primary/40 rounded-md p-6">
                <div className="font-semibold text-accent-primary mb-1">
                    {feature} via extension is coming
                </div>
                <div className="text-text-secondary text-sm leading-relaxed mb-2">
                    You are signed in with the R2 Wallet extension. Right now
                    the extension can sign transfers and prove account
                    ownership, but {feature.toLowerCase()} through the
                    extension is still being built.
                </div>
                <div className="text-text-muted text-xs leading-relaxed">
                    To {feature.toLowerCase()} today, sign out and sign back
                    in with your brain key. Your extension data is unaffected.
                </div>
            </div>
        );
    }

    return (
        <div className="border border-accent-primary/40 bg-accent-primary/5 rounded-md px-3 py-2 text-xs text-text-secondary leading-relaxed">
            <span className="text-accent-primary font-semibold">
                {feature} via extension is coming.
            </span>{" "}
            Sign in with your brain key to {feature.toLowerCase()} today.
            The extension already protects your view of balances and orders.
        </div>
    );
}
