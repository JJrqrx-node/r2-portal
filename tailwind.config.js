/** @type {import('tailwindcss').Config} */
export default {
    content: ["./index.html", "./src/**/*.{ts,tsx}"],
    theme: {
        extend: {
            colors: {
                bg: {
                    base: "#06080a",
                    panel: "#0d1217",
                    elevated: "#131a21",
                    border: "#1d2932"
                },
                accent: {
                    bid: "#34d399",
                    ask: "#f87171",
                    neutral: "#9ca3af",
                    primary: "#10b981",
                    primaryDark: "#047857"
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
