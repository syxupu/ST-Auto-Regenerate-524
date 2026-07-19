import { createControlled524Response, wrapSseResponseFor524 } from './sse-524.js';

export const GENERATION_PATH = '/api/backends/chat-completions/generate';
const WRAPPER_MARKER = Symbol.for('ST-Auto-Regenerate-524.fetch-wrapper');

/**
 * @param {RequestInfo|URL} input
 * @param {RequestInit|undefined} init
 * @param {string} baseUrl
 * @returns {boolean}
 */
export function isStreamingGenerationRequest(input, init, baseUrl = 'http://localhost/') {
    const rawUrl = typeof input === 'string' || input instanceof URL ? String(input) : input?.url;
    if (!rawUrl) {
        return false;
    }

    let url;
    try {
        url = new URL(rawUrl, baseUrl);
    } catch {
        return false;
    }

    const inputMethod = typeof Request !== 'undefined' && input instanceof Request ? input.method : undefined;
    const method = String(init?.method || inputMethod || 'GET').toUpperCase();
    if (method !== 'POST' || url.pathname !== GENERATION_PATH) {
        return false;
    }

    const body = init?.body;
    if (typeof body !== 'string') {
        return false;
    }

    try {
        return JSON.parse(body)?.stream === true;
    } catch {
        return false;
    }
}

/**
 * Install a chain-friendly global fetch wrapper.
 *
 * @param {typeof globalThis} target
 * @param {{ shouldIntercept: () => boolean, onRequestStarted?: () => boolean|void, on524: (kind: 'http'|'sse') => boolean|void }} hooks
 * @returns {() => void} uninstall callback
 */
export function installGenerationFetchInterceptor(target, hooks) {
    const currentFetch = target.fetch;
    if (typeof currentFetch !== 'function') {
        throw new Error('Global fetch is unavailable.');
    }

    if (currentFetch[WRAPPER_MARKER]) {
        return () => {};
    }

    const wrappedFetch = async function (...args) {
        const [input, init] = args;
        const baseUrl = target.location?.href || 'http://localhost/';
        const eligibleRequest = hooks.shouldIntercept()
            && isStreamingGenerationRequest(input, init, baseUrl);
        if (eligibleRequest) hooks.onRequestStarted?.();
        const response = await currentFetch.apply(this, args);

        if (!eligibleRequest || !hooks.shouldIntercept()) {
            return response;
        }

        if (response.status === 524) {
            if (hooks.on524('http') === false) return response;
            return createControlled524Response(response);
        }

        if (response.ok && response.body) {
            return wrapSseResponseFor524(response, () => hooks.on524('sse'));
        }

        return response;
    };

    Object.defineProperty(wrappedFetch, WRAPPER_MARKER, { value: true });
    target.fetch = wrappedFetch;

    return () => {
        if (target.fetch === wrappedFetch) {
            target.fetch = currentFetch;
        }
    };
}
