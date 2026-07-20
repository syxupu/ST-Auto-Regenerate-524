export const SETTINGS_KEY = 'autoRegenerate524';

export const SETTINGS_LIMITS = Object.freeze({
    noOutputTimeoutSeconds: Object.freeze({ min: 0, max: 3600 }),
    retryDelaySeconds: Object.freeze({ min: 1, max: 3600 }),
    maxRetries: Object.freeze({ min: 0, max: 100 }),
});

export const DEFAULT_SETTINGS = Object.freeze({
    enabled: true,
    forceStreaming: true,
    noOutputTimeoutSeconds: 60,
    retryDelaySeconds: 3,
    maxRetries: 0,
    language: 'auto',
});

const SUPPORTED_LANGUAGES = new Set(['auto', 'zh', 'en']);

function normalizeInteger(value, { min, max }, fallback) {
    const number = Number(value);
    if (!Number.isFinite(number)) return fallback;
    return Math.min(max, Math.max(min, Math.trunc(number)));
}

export function normalizeSettings(value = {}) {
    const input = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
    return {
        enabled: typeof input.enabled === 'boolean' ? input.enabled : DEFAULT_SETTINGS.enabled,
        forceStreaming: typeof input.forceStreaming === 'boolean'
            ? input.forceStreaming
            : DEFAULT_SETTINGS.forceStreaming,
        noOutputTimeoutSeconds: normalizeInteger(
            input.noOutputTimeoutSeconds,
            SETTINGS_LIMITS.noOutputTimeoutSeconds,
            DEFAULT_SETTINGS.noOutputTimeoutSeconds,
        ),
        retryDelaySeconds: normalizeInteger(
            input.retryDelaySeconds,
            SETTINGS_LIMITS.retryDelaySeconds,
            DEFAULT_SETTINGS.retryDelaySeconds,
        ),
        maxRetries: normalizeInteger(
            input.maxRetries,
            SETTINGS_LIMITS.maxRetries,
            DEFAULT_SETTINGS.maxRetries,
        ),
        language: SUPPORTED_LANGUAGES.has(input.language) ? input.language : DEFAULT_SETTINGS.language,
    };
}

export function settingsEqual(left, right) {
    return Object.keys(DEFAULT_SETTINGS).every(key => left?.[key] === right?.[key]);
}

export function ensureSettingsStore(extensionSettings) {
    const previous = extensionSettings?.[SETTINGS_KEY];
    const settings = normalizeSettings(previous);
    const changed = !settingsEqual(previous, settings);
    extensionSettings[SETTINGS_KEY] = settings;
    return { settings, changed };
}
