export declare const config: {
    /** Freeplay API base URL — the only config most users need */
    readonly FREEPLAY_API_URL: string;
    /**
     * INTERNAL/ADMIN ONLY — not needed for standard usage.
     * GoKart API base URL — the Freeplay API proxies GoKart calls server-side.
     * MCP clients no longer call GoKart directly.
     */
    readonly GOKART_API_URL: string;
    /**
     * INTERNAL/ADMIN ONLY — not needed for standard usage.
     * GoKart API bearer token — used server-side by the Freeplay API only.
     * MCP clients do not need this token.
     */
    readonly GOKART_TOKEN: string;
    /**
     * INTERNAL/ADMIN ONLY — not needed for standard usage.
     * Redirect service base URL — branded tracking links are created server-side by the API.
     */
    readonly REDIRECT_SERVICE_URL: string;
    /**
     * INTERNAL/ADMIN ONLY — not needed for standard usage.
     * API secret for redirect service auth — used server-side by the API only.
     */
    readonly API_SECRET: string;
    /** Request timeout in ms */
    readonly REQUEST_TIMEOUT: number;
    /** Max retries on transient failures */
    readonly MAX_RETRIES: number;
};
//# sourceMappingURL=config.d.ts.map