import assert from 'node:assert/strict';
import test from 'node:test';

import { ensureStreamingEnabled } from '../lib/streaming-guard.js';

test('streaming guard enables the setting, synchronizes the checkbox and persists once', () => {
    const chatCompletionSettings = { stream_openai: false };
    const streamToggle = { checked: false };
    let saves = 0;

    assert.equal(ensureStreamingEnabled({
        chatCompletionSettings,
        streamToggle,
        saveSettings: () => { saves += 1; },
    }), true);
    assert.equal(chatCompletionSettings.stream_openai, true);
    assert.equal(streamToggle.checked, true);
    assert.equal(saves, 1);
});

test('streaming guard is idempotent but still synchronizes a stale checkbox', () => {
    const chatCompletionSettings = { stream_openai: true };
    const streamToggle = { checked: false };
    let saves = 0;

    assert.equal(ensureStreamingEnabled({
        chatCompletionSettings,
        streamToggle,
        saveSettings: () => { saves += 1; },
    }), false);
    assert.equal(streamToggle.checked, true);
    assert.equal(saves, 0);
});

test('streaming guard safely ignores a missing settings context', () => {
    let saves = 0;
    assert.equal(ensureStreamingEnabled({ saveSettings: () => { saves += 1; } }), false);
    assert.equal(saves, 0);
});
