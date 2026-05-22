import {defineConfig} from "vite";
import react from "@vitejs/plugin-react";
import {nodePolyfills} from "vite-plugin-node-polyfills";

// Vite config — node polyfills are needed because @r-squared/rsquared-js
// transitively pulls in Buffer/crypto/stream from its Browserify-era heritage.
export default defineConfig({
    // Relative base works under both Vercel/Cloudflare (root domain) and under
    // a sub-path proxy host. Vercel serves from "/", relative paths resolve fine.
    base: "./",
    plugins: [
        react(),
        nodePolyfills({
            include: ["buffer", "crypto", "stream", "util", "process", "events", "assert"],
            globals: {Buffer: true, global: true, process: true}
        })
    ],
    define: {
        "process.env": {}
    },
    server: {
        host: true,
        port: 5173
    }
});
