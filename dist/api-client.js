/**
 * HTTP clients for Freeplay API, GoKart API, and Redirect Service.
 * No silent fallbacks. Errors propagate with full context.
 */
import { config } from './config.js';
// ─── Error Classes ───
export class ApiError extends Error {
    status;
    body;
    constructor(message, status, body) {
        super(message);
        this.status = status;
        this.body = body;
        this.name = 'ApiError';
    }
}
export class GoKartApiError extends Error {
    status;
    endpoint;
    body;
    constructor(message, status, endpoint, body) {
        super(message);
        this.status = status;
        this.endpoint = endpoint;
        this.body = body;
        this.name = 'GoKartApiError';
    }
}
/**
 * Make a request to the Freeplay API service.
 * Retries on 5xx up to MAX_RETRIES times.
 */
export async function freeplayApi(path, options = {}) {
    const { method = 'GET', body, params } = options;
    const url = new URL(path, config.FREEPLAY_API_URL);
    if (params) {
        for (const [key, value] of Object.entries(params)) {
            if (value !== undefined && value !== null && value !== '') {
                url.searchParams.set(key, String(value));
            }
        }
    }
    let lastError = null;
    const maxAttempts = config.MAX_RETRIES + 1;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
            const controller = new AbortController();
            const timeout = setTimeout(() => controller.abort(), config.REQUEST_TIMEOUT);
            const response = await fetch(url.toString(), {
                method,
                headers: {
                    'Content-Type': 'application/json',
                    'Accept': 'application/json',
                    'User-Agent': 'freeplay-mcp-server/1.0.0',
                },
                body: body ? JSON.stringify(body) : undefined,
                signal: controller.signal,
            });
            clearTimeout(timeout);
            if (!response.ok) {
                const responseBody = await response.text().catch(() => '');
                let parsed;
                try {
                    parsed = JSON.parse(responseBody);
                }
                catch {
                    parsed = responseBody;
                }
                if (response.status >= 500 && attempt < maxAttempts) {
                    lastError = new ApiError(`Freeplay API ${method} ${path} returned ${response.status}: ${responseBody}`, response.status, parsed);
                    await delay(attempt * 500);
                    continue;
                }
                throw new ApiError(`Freeplay API ${method} ${path} returned ${response.status}: ${responseBody}`, response.status, parsed);
            }
            return await response.json();
        }
        catch (err) {
            if (err instanceof ApiError)
                throw err;
            lastError = err instanceof Error ? err : new Error(String(err));
            if (attempt < maxAttempts) {
                await delay(attempt * 500);
                continue;
            }
        }
    }
    throw lastError ?? new Error(`Freeplay API request failed after ${maxAttempts} attempts: ${path}`);
}
// ─── GoKart API Client ───
/**
 * GET request to GoKart API.
 * NO fallbacks — if GoKart fails, the error propagates.
 */
export async function gokartGet(path, params) {
    if (!config.GOKART_TOKEN) {
        throw new GoKartApiError('GOKART_FREEPLAY_TOKEN is not set', 0, path);
    }
    const url = new URL(`/api/v1${path}`, config.GOKART_API_URL);
    if (params) {
        for (const [key, value] of Object.entries(params)) {
            if (value !== undefined && value !== null && value !== '') {
                url.searchParams.set(key, String(value));
            }
        }
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), config.REQUEST_TIMEOUT);
    let response;
    try {
        response = await fetch(url.toString(), {
            method: 'GET',
            headers: {
                Authorization: `Bearer ${config.GOKART_TOKEN}`,
                Accept: 'application/json',
            },
            signal: controller.signal,
        });
    }
    catch (err) {
        clearTimeout(timeout);
        const msg = err instanceof Error ? err.message : String(err);
        throw new GoKartApiError(`GoKart API request failed: ${msg}`, 0, path);
    }
    clearTimeout(timeout);
    if (!response.ok) {
        const body = await response.text().catch(() => '');
        throw new GoKartApiError(`GoKart API ${path} returned ${response.status}: ${body}`, response.status, path, body);
    }
    return await response.json();
}
/**
 * GET request to GoKart API that captures the 302 Location header
 * instead of following the redirect. Returns the redirect URL.
 */
export async function gokartGetRedirect(path, params) {
    if (!config.GOKART_TOKEN) {
        throw new GoKartApiError('GOKART_FREEPLAY_TOKEN is not set', 0, path);
    }
    const url = new URL(`/api/v1${path}`, config.GOKART_API_URL);
    if (params) {
        for (const [key, value] of Object.entries(params)) {
            if (value !== undefined && value !== null && value !== '') {
                url.searchParams.set(key, String(value));
            }
        }
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), config.REQUEST_TIMEOUT);
    let response;
    try {
        response = await fetch(url.toString(), {
            method: 'GET',
            headers: {
                Authorization: `Bearer ${config.GOKART_TOKEN}`,
                Accept: 'application/json',
            },
            redirect: 'manual',
            signal: controller.signal,
        });
    }
    catch (err) {
        clearTimeout(timeout);
        const msg = err instanceof Error ? err.message : String(err);
        throw new GoKartApiError(`GoKart API redirect request failed: ${msg}`, 0, path);
    }
    clearTimeout(timeout);
    const location = response.headers.get('location');
    if (!location) {
        const body = await response.text().catch(() => '');
        throw new GoKartApiError(`GoKart API ${path} returned ${response.status} but no Location header. Body: ${body}`, response.status, path, body);
    }
    return location;
}
/**
 * Create a branded redirect link via the redirect service.
 */
export async function createBrandedRedirect(trackingUrl, offerId, userId, agentId, gokartOfferLinkId) {
    const url = `${config.REDIRECT_SERVICE_URL}/api/create`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), config.REQUEST_TIMEOUT);
    let response;
    try {
        response = await fetch(url, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Accept': 'application/json',
                ...(config.API_SECRET ? { 'x-api-secret': config.API_SECRET } : {}),
            },
            body: JSON.stringify({
                tracking_url: trackingUrl,
                offer_id: offerId,
                user_id: userId,
                agent_id: agentId,
                gokart_offer_link_id: gokartOfferLinkId ?? offerId,
            }),
            signal: controller.signal,
        });
    }
    catch (err) {
        clearTimeout(timeout);
        const msg = err instanceof Error ? err.message : String(err);
        throw new Error(`Redirect service request failed: ${msg}`);
    }
    clearTimeout(timeout);
    if (!response.ok) {
        const body = await response.text().catch(() => '');
        throw new Error(`Redirect service returned ${response.status}: ${body}`);
    }
    return await response.json();
}
// ─── Helpers ───
function delay(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}
//# sourceMappingURL=api-client.js.map