import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';

import { AutoRegenerate524Controller } from '../lib/retry-controller.js';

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

function createHarness({ delayMs = 5, groupId = null, outcomes = [], abortAttemptOnFailure = true } = {}) {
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
    let currentChatId = 'chat-a';
    let currentCharacterId = 'character-a';
    let currentGroupId = groupId;
    let autoContinueEnabled = true;
    let controller;

    const dependencies = {
        eventSource,
        eventTypes,
        delayMs,
        getChat: () => chat,
        getChatId: () => currentChatId,
        getCharacterId: () => currentCharacterId,
        getGroupId: () => currentGroupId,
        getAutoContinueEnabled: () => autoContinueEnabled,
        setAutoContinueEnabled(value) {
            autoContinueEnabled = value;
            autoContinueChanges.push(value);
        },
        notifyRetry: attempt => toasts.push(attempt),
        setSendButtonState: state => sendStates.push(state),
        setExternalAbortController(abortController) {
            externalAbortControllers.push(abortController);
        },
        stopGeneration: () => stopCalls.push(Date.now()),
        activateSendButtons() {},
        deactivateSendButtons() {},
        async deleteLastMessage() { chat.pop(); },
        async saveChatConditional() {},
        async generate(type, options = {}) {
            calls.push({ type, at: Date.now() });
            eventSource.emit(eventTypes.GENERATION_STARTED, type, {}, false);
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
    assert.equal(harness.stopCalls.length, 0);
    assert.equal(harness.getAutoContinueEnabled(), true);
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
});
