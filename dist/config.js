import dotenv from 'dotenv';
dotenv.config();
export const config = {
    /** Freeplay API base URL — the only config most users need */
    FREEPLAY_API_URL: process.env.FREEPLAY_API_URL ?? 'https://a2a-api.vercel.app',
    /**
     * INTERNAL/ADMIN ONLY — not needed for standard usage.
     * GoKart API base URL — the Freeplay API proxies GoKart calls server-side.
     * MCP clients no longer call GoKart directly.
     */
    GOKART_API_URL: process.env.GOKART_FREEPLAY_API_URL ?? 'https://api.freeplay.getgokart.ai',
    /**
     * INTERNAL/ADMIN ONLY — not needed for standard usage.
     * GoKart API bearer token — used server-side by the Freeplay API only.
     * MCP clients do not need this token.
     */
    GOKART_TOKEN: process.env.GOKART_FREEPLAY_TOKEN ?? '',
    /**
     * INTERNAL/ADMIN ONLY — not needed for standard usage.
     * Redirect service base URL — branded tracking links are created server-side by the API.
     */
    REDIRECT_SERVICE_URL: process.env.REDIRECT_SERVICE_URL ?? 'https://go.joinfreeplay.com',
    /**
     * INTERNAL/ADMIN ONLY — not needed for standard usage.
     * API secret for redirect service auth — used server-side by the API only.
     */
    API_SECRET: process.env.API_SECRET ?? '',
    /** Request timeout in ms */
    REQUEST_TIMEOUT: Number(process.env.FREEPLAY_TIMEOUT ?? 15000),
    /** Max retries on transient failures */
    MAX_RETRIES: Number(process.env.FREEPLAY_MAX_RETRIES ?? 2),
};
//# sourceMappingURL=config.js.map