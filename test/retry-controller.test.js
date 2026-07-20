import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';

import {
    AutoRegenerate524Controller,
    hasVisibleAttemptOutput,
} from '../lib/retry-controller.js';

const eventTypes = {
    GENERATION_STARTED: 'generation_started',
    GENERATION_ENDED: 'generation_ended',
    GENERATION_STOPPED: 'generation_stopped',
    CHAT_CHANGED: 'chat_changed',
};

const sleep = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

async function waitFor(predicate, timeout = 1000) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
        if (predicate()) return;
        await sleep(2);
    }
    throw new Error('Timed out waiting for test condition.');
}

function createHarness({
    delayMs = 5,
    groupId = null,
    outcomes = [],
    abortAttemptOnFailure = true,
    settings = null,
    now = null,
    noOutputTimeoutMs = null,
    outputPollMs = 2,
} = {}) {
    const eventSource = new EventEmitter();
    const chat = [
        { is_user: false, mes: 'greeting' },
        { is_user: true, mes: 'only user message' },
    ];
    const calls = [];
    const toasts = [];
    const sendStates = [];
    const stopCalls = [];
    const externalAbortControllers = [];
    const autoContinueChanges = [];
    const retryDelays = [];
    const exhausted = [];
    const retryReasons = [];
    const statuses = [];
    const streamingGuards = [];
    let currentChatId = 'chat-a';
    let currentCharacterId = 'character-a';
    let currentGroupId = groupId;
    let autoContinueEnabled = true;
    let controller;

    const dependencies = {
        eventSource,
        eventTypes,
        delayMs,
        ...(noOutputTimeoutMs !== null ? { noOutputTimeoutMs } : {}),
        outputPollMs,
        ...(settings ? { getSettings: () => settings } : {}),
        ...(now ? { now } : {}),
        onStatusChange: status => statuses.push(status),
        ensureStreaming: () => streamingGuards.push(Date.now()),
        getChat: () => chat,
        getChatId: () => currentChatId,
        getCharacterId: () => currentCharacterId,
        getGroupId: () => currentGroupId,
        getAutoContinueEnabled: () => autoContinueEnabled,
        setAutoContinueEnabled(value) {
            autoContinueEnabled = value;
            autoContinueChanges.push(value);
        },
        notifyRetry: (attempt, retryDelayMs, failureKind, timeoutMs) => {
            toasts.push(attempt);
            retryDelays.push(retryDelayMs);
            retryReasons.push({ failureKind, timeoutMs });
        },
        notifyExhausted: maxRetries => exhausted.push(maxRetries),
        setSendButtonState: state => sendStates.push(state),
        setExternalAbortController(abortController) {
            externalAbortControllers.push(abortController);
        },
        stopGeneration() {
            stopCalls.push(Date.now());
            if (controller?.internalStopAttempt) {
                externalAbortControllers.at(-1)?.abort('no-output-timeout');
                eventSource.emit(eventTypes.GENERATION_ENDED);
                eventSource.emit(eventTypes.GENERATION_STOPPED);
            }
        },
        activateSendButtons() {},
        deactivateSendButtons() {},
        async deleteLastMessage() { chat.pop(); },
        async saveChatConditional() {},
        async generate(type, options = {}) {
            calls.push({ type, at: Date.now() });
            eventSource.emit(eventTypes.GENERATION_STARTED, type, {}, false);
            controller.onRequestStarted();
            await sleep(1);
            const outcome = outcomes.shift() ?? 'success';
            if (outcome === 'pending') {
                await new Promise(resolve => {
                    if (options.signal?.aborted) return resolve();
                    options.signal?.addEventListener('abort', resolve, { once: true });
                });
                eventSource.emit(eventTypes.GENERATION_ENDED);
                return;
            }
            if (outcome === 'silent') {
                await new Promise(resolve => {
                    if (options.signal?.aborted) return resolve();
                    options.signal?.addEventListener('abort', resolve, { once: true });
                });
                return;
            }
            chat.push({ is_user: false, mes: outcome === 'success' ? 'final answer' : 'failed partial' });
            if (outcome === '524') {
                controller.mark524('sse');
                if (abortAttemptOnFailure) externalAbortControllers.at(-1)?.abort();
            }
            eventSource.emit(eventTypes.GENERATION_ENDED);
        },
    };

    controller = new AutoRegenerate524Controller(dependencies);
    controller.install();

    return {
        controller,
        eventSource,
        chat,
        calls,
        toasts,
        sendStates,
        stopCalls,
        externalAbortControllers,
        autoContinueChanges,
        retryDelays,
        exhausted,
        retryReasons,
        statuses,
        streamingGuards,
        getAutoContinueEnabled: () => autoContinueEnabled,
        setChatId(value) { currentChatId = value; },
        setCharacterId(value) { currentCharacterId = value; },
        setGroupId(value) { currentGroupId = value; },
    };
}

function failInitialAttempt(harness, type = 'normal', partial = 'initial partial') {
    harness.eventSource.emit(eventTypes.GENERATION_STARTED, type, {}, false);
    harness.chat.push({ is_user: false, mes: partial });
    assert.equal(harness.controller.mark524('http'), true);
    harness.eventSource.emit(eventTypes.GENERATION_ENDED);
}

test('iteratively retries two 524 failures and keeps only the final answer', async () => {
    const harness = createHarness({ outcomes: ['524', 'success'] });
    failInitialAttempt(harness);

    await waitFor(() => harness.controller.session === null);

    assert.equal(harness.calls.length, 2);
    assert.deepEqual(harness.calls.map(call => call.type), ['regenerate', 'regenerate']);
    assert.ok(harness.calls[1].at - harness.calls[0].at >= 4);
    assert.deepEqual(harness.toasts, [1, 2]);
    assert.equal(harness.externalAbortControllers.length, 2);
    assert.notEqual(harness.externalAbortControllers[0], harness.externalAbortControllers[1]);
    assert.equal(harness.externalAbortControllers[0].signal.aborted, true);
    assert.equal(harness.externalAbortControllers[1].signal.aborted, false);
    assert.deepEqual(harness.autoContinueChanges, [false, true, false, true]);
    assert.equal(harness.getAutoContinueEnabled(), true);
    assert.deepEqual(harness.chat.map(message => message.mes), ['greeting', 'only user message', 'final answer']);
    assert.equal(harness.chat.filter(message => message.is_user).length, 1);
    assert.equal(harness.sendStates.at(-1), false);
    assert.deepEqual(
        harness.statuses.map(status => [status.phase, status.attempt]),
        [
            ['idle', 0],
            ['countdown', 1],
            ['generating', 1],
            ['countdown', 2],
            ['generating', 2],
            ['idle', 0],
        ],
    );
});

test('visible output detection accepts answer or reasoning but ignores placeholders and prior messages', () => {
    const prior = { is_user: true, mes: 'question' };
    const attempt = { startLastMessage: prior };
    assert.equal(hasVisibleAttemptOutput(attempt, [prior]), false);
    assert.equal(hasVisibleAttemptOutput(attempt, [prior, { is_user: false, mes: '...' }]), false);
    assert.equal(hasVisibleAttemptOutput(attempt, [prior, { is_user: false, mes: 'answer' }]), true);
    assert.equal(hasVisibleAttemptOutput(attempt, [prior, {
        is_user: false,
        mes: '',
        extra: { reasoning: 'thinking' },
    }]), true);
});

test('no visible output reaches the configured threshold and starts an automatic Regenerate', async () => {
    const harness = createHarness({
        delayMs: 1,
        noOutputTimeoutMs: 12,
        outcomes: ['success'],
    });
    harness.eventSource.emit(eventTypes.GENERATION_STARTED, 'normal', {}, false);
    harness.chat.push({ is_user: false, mes: '...' });
    assert.equal(harness.controller.onRequestStarted(), true);

    await waitFor(() => harness.controller.session === null);

    assert.equal(harness.stopCalls.length, 1);
    assert.equal(harness.calls.length, 1);
    assert.deepEqual(harness.toasts, [1]);
    assert.deepEqual(harness.retryReasons, [{
        failureKind: 'no-output-timeout',
        timeoutMs: 12,
    }]);
    assert.equal(harness.chat.at(-1).mes, 'final answer');
});

test('first visible content permanently disarms the request watchdog', async () => {
    const harness = createHarness({ noOutputTimeoutMs: 15 });
    harness.eventSource.emit(eventTypes.GENERATION_STARTED, 'normal', {}, false);
    harness.chat.push({ is_user: false, mes: '...' });
    assert.equal(harness.controller.onRequestStarted(), true);
    harness.chat.at(-1).mes = 'first token';
    await sleep(20);

    assert.equal(harness.stopCalls.length, 0);
    assert.equal(harness.controller.onRequestStarted(), false);
    harness.eventSource.emit(eventTypes.GENERATION_ENDED);
    assert.equal(harness.controller.session, null);
});

test('zero disables proactive no-output timeouts', async () => {
    const settings = {
        enabled: true,
        noOutputTimeoutSeconds: 0,
        retryDelaySeconds: 3,
        maxRetries: 0,
    };
    const harness = createHarness({ settings });
    harness.eventSource.emit(eventTypes.GENERATION_STARTED, 'normal', {}, false);
    harness.chat.push({ is_user: false, mes: '...' });
    assert.equal(harness.controller.onRequestStarted(), false);
    await sleep(20);
    assert.equal(harness.stopCalls.length, 0);
    harness.eventSource.emit(eventTypes.GENERATION_ENDED);
});

test('each automatic request gets its own no-output watchdog', async () => {
    const harness = createHarness({
        delayMs: 1,
        noOutputTimeoutMs: 12,
        outcomes: ['silent', 'success'],
    });
    failInitialAttempt(harness);

    await waitFor(() => harness.controller.session === null);

    assert.equal(harness.calls.length, 2);
    assert.equal(harness.stopCalls.length, 1);
    assert.deepEqual(harness.retryReasons.map(item => item.failureKind), [
        'http',
        'no-output-timeout',
    ]);
    assert.equal(harness.chat.at(-1).mes, 'final answer');
});

test('manual stop and chat changes cancel an armed no-output watchdog', async () => {
    const manual = createHarness({ noOutputTimeoutMs: 15 });
    manual.eventSource.emit(eventTypes.GENERATION_STARTED, 'normal', {}, false);
    manual.chat.push({ is_user: false, mes: '...' });
    manual.controller.onRequestStarted();
    manual.eventSource.emit(eventTypes.GENERATION_STOPPED);

    const changed = createHarness({ noOutputTimeoutMs: 15 });
    changed.eventSource.emit(eventTypes.GENERATION_STARTED, 'normal', {}, false);
    changed.chat.push({ is_user: false, mes: '...' });
    changed.controller.onRequestStarted();
    changed.setChatId('chat-b');
    changed.eventSource.emit(eventTypes.CHAT_CHANGED);

    await sleep(25);
    assert.equal(manual.stopCalls.length, 0);
    assert.equal(changed.stopCalls.length, 1);
    assert.equal(manual.controller.session, null);
    assert.equal(changed.controller.session, null);
});

test('runtime status resets its timestamp when an automatic request starts', async () => {
    let timestamp = 1000;
    const harness = createHarness({
        outcomes: ['success'],
        now: () => {
            const current = timestamp;
            timestamp += 5000;
            return current;
        },
    });
    failInitialAttempt(harness);

    await waitFor(() => harness.controller.session === null);

    const countdown = harness.statuses.find(status => status.phase === 'countdown');
    const generating = harness.statuses.find(status => status.phase === 'generating');
    assert.equal(countdown.attempt, 1);
    assert.equal(countdown.startedAt, 1000);
    assert.equal(generating.attempt, 1);
    assert.equal(generating.startedAt, 6000);
});

test('finite retry limit counts only automatic Regenerate calls and cleans the final failure', async () => {
    const settings = { enabled: true, retryDelaySeconds: 3, maxRetries: 2 };
    const harness = createHarness({ settings, outcomes: ['524', '524'] });
    failInitialAttempt(harness);

    await waitFor(() => harness.controller.session === null);

    assert.equal(harness.calls.length, 2);
    assert.deepEqual(harness.toasts, [1, 2]);
    assert.deepEqual(harness.exhausted, [2]);
    assert.deepEqual(harness.chat.map(message => message.mes), ['greeting', 'only user message']);
    assert.equal(harness.sendStates.at(-1), false);
    assert.equal(harness.getAutoContinueEnabled(), true);
    assert.equal(harness.statuses.at(-1).phase, 'idle');
});

test('zero retry limit remains unlimited', async () => {
    const settings = { enabled: true, retryDelaySeconds: 3, maxRetries: 0 };
    const harness = createHarness({ settings, outcomes: ['524', '524', 'success'] });
    failInitialAttempt(harness);

    await waitFor(() => harness.controller.session === null);

    assert.equal(harness.calls.length, 3);
    assert.deepEqual(harness.exhausted, []);
    assert.equal(harness.chat.at(-1).mes, 'final answer');
});

test('configured retry delay is exposed in seconds while tests may override milliseconds', () => {
    const settings = { enabled: true, retryDelaySeconds: 7, maxRetries: 0 };
    const harness = createHarness({ delayMs: null, settings });
    assert.equal(harness.controller.getRetryDelayMs(), 7000);

    const fastHarness = createHarness({ delayMs: 4, settings });
    assert.equal(fastHarness.controller.getRetryDelayMs(), 4);
});

test('manual Regenerate deletes only the failed replacement, not the original by identity', async () => {
    const harness = createHarness({ outcomes: ['success'] });
    const originalReply = { is_user: false, mes: 'old reply' };
    harness.chat.push(originalReply);

    harness.eventSource.emit(eventTypes.GENERATION_STARTED, 'regenerate', {}, false);
    harness.chat.pop();
    harness.chat.push({ is_user: false, mes: 'failed replacement' });
    harness.controller.mark524('sse');
    harness.eventSource.emit(eventTypes.GENERATION_ENDED);

    await waitFor(() => harness.controller.session === null);
    assert.deepEqual(harness.chat.map(message => message.mes), ['greeting', 'only user message', 'final answer']);
    assert.deepEqual(harness.toasts, [1]);
});

test('manual stop during the retry delay prevents the next request', async () => {
    const harness = createHarness({ delayMs: 40, outcomes: ['success'] });
    failInitialAttempt(harness);
    await waitFor(() => harness.toasts.length === 1);

    harness.eventSource.emit(eventTypes.GENERATION_STOPPED);
    await sleep(60);

    assert.equal(harness.calls.length, 0);
    assert.equal(harness.controller.session, null);
    assert.equal(harness.sendStates.at(-1), false);
    assert.equal(harness.statuses.at(-1).phase, 'idle');
    assert.equal(harness.stopCalls.length, 0);
    assert.equal(harness.getAutoContinueEnabled(), true);
});

test('disabling during the retry delay cancels the automatic retry', async () => {
    const settings = { enabled: true, retryDelaySeconds: 3, maxRetries: 0 };
    const harness = createHarness({ delayMs: 40, settings, outcomes: ['success'] });
    failInitialAttempt(harness);
    await waitFor(() => harness.toasts.length === 1);

    settings.enabled = false;
    harness.controller.onSettingsChanged();
    await sleep(60);

    assert.equal(harness.calls.length, 0);
    assert.equal(harness.controller.session, null);
    assert.equal(harness.stopCalls.length, 0);
    assert.equal(harness.sendStates.at(-1), false);
    assert.equal(harness.statuses.at(-1).phase, 'idle');
});

test('disabling during an active automatic request aborts it and restores idle status', async () => {
    const settings = { enabled: true, retryDelaySeconds: 3, maxRetries: 0 };
    const harness = createHarness({ delayMs: 1, settings, outcomes: ['pending'] });
    failInitialAttempt(harness);
    await waitFor(() => harness.calls.length === 1 && harness.controller.activeAttempt !== null);

    settings.enabled = false;
    harness.controller.onSettingsChanged();
    await waitFor(() => harness.controller.session === null);

    assert.equal(harness.stopCalls.length, 1);
    assert.equal(harness.externalAbortControllers.at(-1).signal.aborted, true);
    assert.equal(harness.statuses.at(-1).phase, 'idle');
});

test('disabling while the original user generation is active does not stop it', () => {
    const settings = { enabled: true, retryDelaySeconds: 3, maxRetries: 0 };
    const harness = createHarness({ settings });
    harness.eventSource.emit(eventTypes.GENERATION_STARTED, 'normal', {}, false);

    settings.enabled = false;
    harness.controller.onSettingsChanged();

    assert.equal(harness.controller.session, null);
    assert.equal(harness.stopCalls.length, 0);
    assert.equal(harness.controller.canInterceptRequest(), false);
    assert.deepEqual(harness.statuses.map(status => status.phase), ['idle']);
});

test('disabled setting excludes otherwise eligible generations', () => {
    const settings = { enabled: false, retryDelaySeconds: 3, maxRetries: 0 };
    const harness = createHarness({ settings });
    harness.eventSource.emit(eventTypes.GENERATION_STARTED, 'normal', {}, false);
    assert.equal(harness.controller.canInterceptRequest(), false);
    assert.equal(harness.controller.session, null);
    assert.equal(harness.statuses.at(-1).phase, 'idle');
});

test('chat switch cancels the pending retry', async () => {
    const harness = createHarness({ delayMs: 40, outcomes: ['success'] });
    failInitialAttempt(harness);
    await waitFor(() => harness.toasts.length === 1);

    harness.setChatId('chat-b');
    harness.eventSource.emit(eventTypes.CHAT_CHANGED);
    await sleep(60);

    assert.equal(harness.calls.length, 0);
    assert.equal(harness.controller.session, null);
    assert.equal(harness.stopCalls.length, 0);
    assert.equal(harness.statuses.at(-1).phase, 'idle');
});

test('chat switch aborts a retry that has entered prompt assembly', async () => {
    const harness = createHarness({ delayMs: 1, outcomes: ['pending'] });
    failInitialAttempt(harness);
    await waitFor(() => harness.calls.length === 1 && harness.controller.activeAttempt !== null);

    harness.setChatId('chat-b');
    harness.eventSource.emit(eventTypes.CHAT_CHANGED);
    await waitFor(() => harness.controller.session === null);

    assert.equal(harness.calls.length, 1);
    assert.equal(harness.stopCalls.length, 1);
    assert.equal(harness.statuses.at(-1).phase, 'idle');
});

test('background dry-run generation does not cancel a pending retry', async () => {
    const harness = createHarness({ delayMs: 20, outcomes: ['success'] });
    failInitialAttempt(harness);
    await waitFor(() => harness.toasts.length === 1);

    harness.eventSource.emit(eventTypes.GENERATION_STARTED, 'normal', {}, true);
    harness.eventSource.emit(eventTypes.GENERATION_ENDED);

    await waitFor(() => harness.controller.session === null);
    assert.equal(harness.calls.length, 1);
    assert.deepEqual(harness.chat.map(message => message.mes), ['greeting', 'only user message', 'final answer']);
});

test('non-524 completion never starts a retry session', async () => {
    const harness = createHarness();
    harness.eventSource.emit(eventTypes.GENERATION_STARTED, 'normal', {}, false);
    harness.eventSource.emit(eventTypes.GENERATION_ENDED);
    await sleep(20);
    assert.equal(harness.calls.length, 0);
    assert.equal(harness.controller.session, null);
    assert.deepEqual(harness.toasts, []);
});

test('group, Continue, Swipe, quiet, dry-run and automatic generations are excluded', () => {
    const harness = createHarness({ groupId: 'group-a' });
    harness.eventSource.emit(eventTypes.GENERATION_STARTED, 'normal', {}, false);
    assert.equal(harness.controller.canInterceptRequest(), false);

    harness.setGroupId(null);
    for (const type of ['continue', 'swipe', 'quiet']) {
        harness.eventSource.emit(eventTypes.GENERATION_STARTED, type, {}, false);
        assert.equal(harness.controller.canInterceptRequest(), false);
    }
    harness.eventSource.emit(eventTypes.GENERATION_STARTED, 'normal', {}, true);
    assert.equal(harness.controller.canInterceptRequest(), false);
    harness.eventSource.emit(eventTypes.GENERATION_STARTED, 'normal', { automatic_trigger: true }, false);
    assert.equal(harness.controller.canInterceptRequest(), false);
    assert.equal(harness.streamingGuards.length, 0);
});

test('streaming guard runs for eligible Normal and every Regenerate attempt', async () => {
    const harness = createHarness({ delayMs: 1, outcomes: ['524', 'success'] });
    failInitialAttempt(harness);

    await waitFor(() => harness.controller.session === null);

    assert.equal(harness.streamingGuards.length, 3);
});
