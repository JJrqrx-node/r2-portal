/** @type {import('tailwindcss').Config} */
export default {
    content: ["./index.html", "./src/**/*.{ts,tsx}"],
    theme: {
        extend: {
            colors: {
                bg: {
                    // Institutional dark — deeper near-black, calmer panels
                    base: "#08090c",
                    panel: "#0e1014",
                    elevated: "#14171c",
                    border: "#1f242c",
                    borderStrong: "#2a313b"
                },
                accent: {
                    // Single emerald accent
                    primary: "#10b981",
                    primaryHover: "#34d399",
                    primaryDark: "#047857",
                    primarySoft: "rgba(16, 185, 129, 0.10)",
                    // Data semantics
                    bid: "#22c55e",
                    ask: "#ef4444",
                    neutral: "#9aa3b2",
                    warn: "#f59e0b"
                },
                text: {
                    primary: "#e6e8ec",
                    secondary: "#9aa3b2",
                    muted: "#6a7280",
                    faint: "#454c57"
                }
            },
            fontFamily: {
                sans: [
                    "Inter",
                    "ui-sans-serif",
                    "system-ui",
                    "-apple-system",
                    "Segoe UI",
                    "sans-serif"
                ],
                mono: [
                    "JetBrains Mono",
                    "ui-monospace",
                    "SFMono-Regular",
                    "Menlo",
                    "monospace"
                ]
            },
            fontSize: {
                "2xs": ["10px", {lineHeight: "14px", letterSpacing: "0.04em"}],
                label: ["11px", {lineHeight: "14px", letterSpacing: "0.06em"}]
            },
            borderRadius: {
                xs: "2px",
                sm: "3px",
                DEFAULT: "4px",
                md: "6px"
            },
            boxShadow: {
                ring: "0 0 0 2px rgba(16, 185, 129, 0.18)"
            },
            transitionDuration: {
                fast: "120ms",
                base: "160ms"
            }
        }
    },
    plugins: []
};
