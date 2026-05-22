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
    _req: VercelReq,
    res: VercelRes
): Promise<void> {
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
            return Object.keys(sdk).slice(0, 20);
        })
    );

    steps.push(
        await tryStep("import-rsquared-js-ws", async () => {
            const ws = await import("@r-squared/rsquared-js-ws");
            return Object.keys(ws).slice(0, 20);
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
