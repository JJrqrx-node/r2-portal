/** @type {import('tailwindcss').Config} */
export default {
    content: ["./index.html", "./src/**/*.{ts,tsx}"],
    theme: {
        extend: {
            colors: {
                bg: {
                    base: "#0a0b0d",
                    panel: "#111317",
                    elevated: "#161a1f",
                    border: "#1f242c"
                },
                accent: {
                    bid: "#22c55e",
                    ask: "#ef4444",
                    neutral: "#9ca3af",
                    primary: "#f59e0b"
                },
                text: {
                    primary: "#e5e7eb",
                    secondary: "#9ca3af",
                    muted: "#6b7280"
                }
            },
            fontFamily: {
                mono: ["JetBrains Mono", "ui-monospace", "SFMono-Regular", "monospace"],
                sans: ["Inter", "system-ui", "sans-serif"]
            }
        }
    },
    plugins: []
};
