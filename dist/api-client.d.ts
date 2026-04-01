/**
 * HTTP clients for Freeplay API, GoKart API, and Redirect Service.
 * No silent fallbacks. Errors propagate with full context.
 */
export declare class ApiError extends Error {
    status: number;
    body?: unknown | undefined;
    constructor(message: string, status: number, body?: unknown | undefined);
}
export declare class GoKartApiError extends Error {
    status: number;
    endpoint: string;
    body?: string | undefined;
    constructor(message: string, status: number, endpoint: string, body?: string | undefined);
}
interface FreeplayRequestOptions {
    method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
    body?: unknown;
    params?: Record<string, string | number | boolean | undefined | null>;
}
/**
 * Make a request to the Freeplay API service.
 * Retries on 5xx up to MAX_RETRIES times.
 */
export declare function freeplayApi<T>(path: string, options?: FreeplayRequestOptions): Promise<T>;
/**
 * GET request to GoKart API.
 * NO fallbacks — if GoKart fails, the error propagates.
 */
export declare function gokartGet<T>(path: string, params?: Record<string, string | number | boolean | undefined | null>): Promise<T>;
/**
 * GET request to GoKart API that captures the 302 Location header
 * instead of following the redirect. Returns the redirect URL.
 */
export declare function gokartGetRedirect(path: string, params?: Record<string, string | number | boolean | undefined | null>): Promise<string>;
interface RedirectCreateResponse {
    token: string;
    url: string;
}
/**
 * Create a branded redirect link via the redirect service.
 */
export declare function createBrandedRedirect(trackingUrl: string, offerId: string, userId: string, agentId: string, gokartOfferLinkId?: string): Promise<RedirectCreateResponse>;
export {};
//# sourceMappingURL=api-client.d.ts.map