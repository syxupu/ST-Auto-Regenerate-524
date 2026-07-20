import assert from 'node:assert/strict';
import test from 'node:test';

import { getStrings, resolveLanguage } from '../lib/i18n.js';
import {
    DEFAULT_SETTINGS,
    ensureSettingsStore,
    normalizeSettings,
    SETTINGS_KEY,
} from '../lib/settings.js';

test('settings default to enabled with streaming guard, 60-second no-output, three-second delay and unlimited retries', () => {
    assert.deepEqual(normalizeSettings(), DEFAULT_SETTINGS);

    const store = {};
    const result = ensureSettingsStore(store);
    assert.equal(result.changed, true);
    assert.deepEqual(store[SETTINGS_KEY], DEFAULT_SETTINGS);
});

test('settings normalize types, integer values, ranges and language', () => {
    assert.deepEqual(normalizeSettings({
        enabled: false,
        forceStreaming: false,
        noOutputTimeoutSeconds: 90.9,
        retryDelaySeconds: 9.8,
        maxRetries: '12',
        language: 'zh',
    }), {
        enabled: false,
        forceStreaming: false,
        noOutputTimeoutSeconds: 90,
        retryDelaySeconds: 9,
        maxRetries: 12,
        language: 'zh',
    });

    assert.deepEqual(normalizeSettings({
        enabled: 'false',
        forceStreaming: 'false',
        noOutputTimeoutSeconds: -50,
        retryDelaySeconds: -50,
        maxRetries: 9999,
        language: 'de',
    }), {
        enabled: true,
        forceStreaming: true,
        noOutputTimeoutSeconds: 0,
        retryDelaySeconds: 1,
        maxRetries: 100,
        language: 'auto',
    });

    assert.deepEqual(normalizeSettings({
        noOutputTimeoutSeconds: Number.POSITIVE_INFINITY,
        retryDelaySeconds: Number.POSITIVE_INFINITY,
        maxRetries: Number.NaN,
    }), DEFAULT_SETTINGS);

    assert.equal(normalizeSettings({ noOutputTimeoutSeconds: 9999 }).noOutputTimeoutSeconds, 3600);
    assert.equal(normalizeSettings({ noOutputTimeoutSeconds: '0' }).noOutputTimeoutSeconds, 0);
});

test('an already normalized settings store is retained without a migration save', () => {
    const store = { [SETTINGS_KEY]: { ...DEFAULT_SETTINGS } };
    const result = ensureSettingsStore(store);
    assert.equal(result.changed, false);
    assert.deepEqual(result.settings, DEFAULT_SETTINGS);
});

test('language supports automatic Chinese detection and explicit overrides', () => {
    assert.equal(resolveLanguage('auto', 'zh-CN'), 'zh');
    assert.equal(resolveLanguage('auto', 'zh-TW'), 'zh');
    assert.equal(resolveLanguage('auto', 'en-US'), 'en');
    assert.equal(resolveLanguage('auto', 'ja-JP'), 'en');
    assert.equal(resolveLanguage('zh', 'en-US'), 'zh');
    assert.equal(resolveLanguage('en', 'zh-CN'), 'en');

    assert.match(getStrings('auto', 'zh-CN').retryNotice({ attempt: 2, seconds: 7 }), /7 秒.*第 2 次/);
    assert.match(getStrings('zh', 'en-US').retryNotice({
        attempt: 2,
        seconds: 3,
        reason: 'no-output-timeout',
        timeoutSeconds: 60,
    }), /60 秒未收到可见内容.*第 2 次/);
    assert.equal(
        getStrings('auto', 'zh-CN').statusCountdownElapsed({ elapsed: 2, total: 7 }),
        '已等待 2 / 7 秒',
    );
    assert.match(getStrings('en', 'zh-CN').statusGenerating({ attempt: 3 }), /attempt 3.*Requesting/);
    assert.match(getStrings('en', 'zh-CN').exhaustedNotice({ maxRetries: 3 }), /limit of 3/);
    assert.match(getStrings('en', 'zh-CN').noOutputTimeoutHelp, /Default: 60.*0 to disable/);
});
