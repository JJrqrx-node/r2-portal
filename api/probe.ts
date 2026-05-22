// Bare probe in ESM. Lazy-imports the SDK inside the handler so any
// failure surfaces as JSON instead of FUNCTION_INVOCATION_FAILED.

interface VercelReq {
    method?: string;
    headers: Record<string, string | string[] | undefined>;
    query?: Record<string, string | string[] | undefined>;
    body: unknown;
}
interface VercelRes {
    status(code: number): VercelRes;
    json(body: unknown): void;
    setHeader(name: string, value: string): void;
    end(): void;
}

interface StepResult {
    step: string;
    ok: boolean;
    detail?: string;
}

async function tryStep(
    name: string,
    fn: () => unknown | Promise<unknown>
): Promise<StepResult> {
    try {
        const v = await fn();
        let detail: string;
        if (v === null || v === undefined) detail = String(v);
        else if (typeof v === "object")
            detail =
                "object keys=" +
                Object.keys(v as object).slice(0, 12).join(",");
        else detail = String(v).slice(0, 200);
        return {step: name, ok: true, detail};
    } catch (e) {
        const msg =
            e instanceof Error
                ? e.message +
                  " | " +
                  (e.stack || "").split("\n").slice(0, 3).join(" / ")
                : String(e);
        return {step: name, ok: false, detail: msg.slice(0, 600)};
    }
}

export default async function handler(
    req: VercelReq,
    res: VercelRes
): Promise<void> {
    // Gate behind a debug token to prevent recon. Returns 404 unless a valid
    // x-debug-token header is supplied that matches PROBE_DEBUG_TOKEN env var.
    // If the env var is unset, the endpoint is fully disabled.
    const expected = process.env.PROBE_DEBUG_TOKEN;
    const supplied = req.headers["x-debug-token"];
    const suppliedStr = Array.isArray(supplied) ? supplied[0] : supplied;
    if (!expected || !suppliedStr || suppliedStr !== expected) {
        res.setHeader("Cache-Control", "no-store");
        res.status(404).json({error: "Not Found"});
        return;
    }

    const steps: StepResult[] = [];

    steps.push(await tryStep("node-version", () => process.version));
    steps.push(
        await tryStep(
            "env-registrar-id",
            () => process.env.REGISTRAR_ID || "(unset)"
        )
    );
    steps.push(
        await tryStep(
            "env-node-url",
            () => process.env.RQRX_NODE_URL || "(unset)"
        )
    );
    steps.push(
        await tryStep("env-has-wif", () =>
            process.env.REGISTRAR_ACTIVE_WIF
                ? "yes-len=" + process.env.REGISTRAR_ACTIVE_WIF.length
                : "no"
        )
    );

    steps.push(
        await tryStep("import-rsquared-js", async () => {
            const sdk = await import("@r-squared/rsquared-js");
            return (
                "top=" + Object.keys(sdk).slice(0, 20).join(",") +
                " default=" + Object.keys((sdk as Record<string, unknown>).default as object || {}).slice(0, 20).join(",")
            );
        })
    );

    steps.push(
        await tryStep("import-rsquared-js-ws", async () => {
            const ws = await import("@r-squared/rsquared-js-ws");
            return (
                "top=" + Object.keys(ws).slice(0, 20).join(",") +
                " default=" + Object.keys((ws as Record<string, unknown>).default as object || {}).slice(0, 20).join(",")
            );
        })
    );

    steps.push(
        await tryStep("chainconfig-roundtrip", async () => {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const ws: any = await import("@r-squared/rsquared-js-ws");
            const cc = ws.ChainConfig || (ws.default && ws.default.ChainConfig);
            if (!cc) return "NO_CHAINCONFIG";
            cc.setPrefix("RQRX");
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const sdk: any = await import("@r-squared/rsquared-js");
            const PK = sdk.PublicKey || (sdk.default && sdk.default.PublicKey);
            if (!PK) return "NO_PUBLICKEY";
            const pk = PK.fromStringOrThrow("RQRX5Rz3dNWdMAkUDPmN2UZgJGVyD9gJihay64JtxrVSzuQ7yj6a5h");
            return "parsed=" + pk.toPublicKeyString();
        })
    );

    // Simulate the actual register flow's serializer step.
    steps.push(
        await tryStep("simulate-tx-build", async () => {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const ws: any = await import("@r-squared/rsquared-js-ws");
            const cc = ws.ChainConfig || (ws.default && ws.default.ChainConfig);
            cc.setPrefix("RQRX");
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const sdk: any = await import("@r-squared/rsquared-js");
            const TB = sdk.TransactionBuilder || (sdk.default && sdk.default.TransactionBuilder);
            const tr = new TB();
            const k = "RQRX5Rz3dNWdMAkUDPmN2UZgJGVyD9gJihay64JtxrVSzuQ7yj6a5h";
            tr.add_type_operation("account_create", {
                fee: {amount: 0, asset_id: "1.3.0"},
                registrar: "1.2.2002",
                referrer: "1.2.2002",
                referrer_percent: 0,
                name: "jj-test-probe",
                owner: {weight_threshold: 1, account_auths: [], key_auths: [[k, 1]], address_auths: []},
                active: {weight_threshold: 1, account_auths: [], key_auths: [[k, 1]], address_auths: []},
                options: {memo_key: k, voting_account: "1.2.5", num_witness: 0, num_committee: 0, votes: [], extensions: []},
                extensions: {}
            });
            return "tx built ok";
        })
    );

    steps.push(
        await tryStep("import-ws", async () => {
            const w = await import("ws");
            return typeof w;
        })
    );

    res.setHeader("Cache-Control", "no-store");
    res.status(200).json({ok: true, steps});
}
