import assert from 'node:assert/strict';
import test from 'node:test';

import {
    createControlled524Response,
    isStructured524SseEvent,
    splitCompleteSseEvents,
    wrapSseResponseFor524,
} from '../lib/sse-524.js';
import {
    installGenerationFetchInterceptor,
    isStreamingGenerationRequest,
} from '../lib/fetch-interceptor.js';

const encoder = new TextEncoder();

function responseFromChunks(chunks, init = {}) {
    return new Response(new ReadableStream({
        start(controller) {
            for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
            controller.close();
        },
    }), {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
        ...init,
    });
}

async function readText(response) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let text = '';
    while (true) {
        const { done, value } = await reader.read();
        if (done) return text;
        text += decoder.decode(value, { stream: true });
    }
}

test('splits complete SSE events while retaining a partial remainder', () => {
    const input = ': heartbeat\n\ndata: {"a":1}\r\n\r\ndata: {"par';
    assert.deepEqual(splitCompleteSseEvents(input), {
        events: [': heartbeat\n\n', 'data: {"a":1}\r\n\r\n'],
        remainder: 'data: {"par',
    });
});

test('recognizes only structured error.status 524', () => {
    assert.equal(isStructured524SseEvent('data: {"error":{"status":524}}\n\n'), true);
    assert.equal(isStructured524SseEvent('data: {"error":{"status":"524"}}\n\n'), true);
    assert.equal(isStructured524SseEvent('data: {"error":{"status":500,"message":"mentions 524"}}\n\n'), false);
    assert.equal(isStructured524SseEvent('data: {"message":"524"}\n\n'), false);
    assert.equal(isStructured524SseEvent('data: [DONE]\n\n'), false);
});

test('passes ordinary SSE through byte-for-byte', async () => {
    const source = ': heartbeat\n\ndata: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n';
    const wrapped = wrapSseResponseFor524(responseFromChunks([source.slice(0, 17), source.slice(17)]), () => {
        assert.fail('ordinary SSE must not be marked as 524');
    });
    assert.equal(await readText(wrapped), source);
});

test('detects a structured 524 split across arbitrary chunks and fails the stream', async () => {
    let marks = 0;
    const prefix = 'data: {"choices":[{"delta":{"content":"partial"}}]}\n\n';
    const error = 'data: {"error":{"message":"timeout","status":524}}\n\n';
    const wrapped = wrapSseResponseFor524(
        responseFromChunks([prefix, error.slice(0, 13), error.slice(13, 42), error.slice(42)]),
        () => { marks += 1; },
    );

    await assert.rejects(() => readText(wrapped), errorObject => errorObject?.status === 524);
    assert.equal(marks, 1);
});

test('passes a structured 524 through when the controller declines it', async () => {
    const source = 'data: {"error":{"status":524}}\n\n';
    const wrapped = wrapSseResponseFor524(responseFromChunks([source]), () => false);
    assert.equal(await readText(wrapped), source);
});

test('creates a controlled failed SSE stream for a direct HTTP 524', async () => {
    const original = new Response('cloud timeout', { status: 524 });
    const controlled = createControlled524Response(original);
    assert.equal(controlled.status, 200);
    assert.match(controlled.headers.get('content-type'), /text\/event-stream/);
    await assert.rejects(() => readText(controlled), errorObject => errorObject?.status === 524);
});

test('matches only the streaming chat-completions generation request', () => {
    const init = { method: 'POST', body: JSON.stringify({ stream: true }) };
    assert.equal(isStreamingGenerationRequest('/api/backends/chat-completions/generate', init), true);
    assert.equal(isStreamingGenerationRequest('/api/backends/chat-completions/generate', { ...init, body: '{"stream":false}' }), false);
    assert.equal(isStreamingGenerationRequest('/api/tokenizers/openai/count', init), false);
    assert.equal(isStreamingGenerationRequest('/api/backends/chat-completions/generate', { ...init, method: 'GET' }), false);
});

test('fetch interceptor transforms direct and structured 524 but leaves other responses alone', async () => {
    const calls = [];
    const marks = [];
    let requestStarts = 0;
    const responses = [
        new Response('timeout', { status: 524 }),
        responseFromChunks(['data: {"error":{"status":524}}\n\n']),
        new Response('server error', { status: 500 }),
    ];
    const target = {
        location: { href: 'https://example.test/' },
        async fetch(...args) {
            calls.push(args);
            return responses.shift();
        },
    };
    const uninstall = installGenerationFetchInterceptor(target, {
        shouldIntercept: () => true,
        onRequestStarted: () => { requestStarts += 1; },
        on524: kind => marks.push(kind),
    });
    const init = { method: 'POST', body: JSON.stringify({ stream: true }) };

    const direct = await target.fetch('/api/backends/chat-completions/generate', init);
    await assert.rejects(() => readText(direct));
    const structured = await target.fetch('/api/backends/chat-completions/generate', init);
    await assert.rejects(() => readText(structured));
    const non524 = await target.fetch('/api/backends/chat-completions/generate', init);

    assert.equal(non524.status, 500);
    assert.deepEqual(marks, ['http', 'sse']);
    assert.equal(requestStarts, 3);
    assert.equal(calls.length, 3);
    uninstall();
});

test('fetch interceptor preserves 429, empty 200 responses and network errors', async () => {
    const networkError = new TypeError('network unavailable');
    const responses = [
        new Response('rate limited', { status: 429 }),
        new Response('', { status: 200, headers: { 'content-type': 'text/event-stream' } }),
    ];
    const marks = [];
    const target = {
        location: { href: 'https://example.test/' },
        async fetch() {
            if (responses.length) return responses.shift();
            throw networkError;
        },
    };
    installGenerationFetchInterceptor(target, {
        shouldIntercept: () => true,
        on524: kind => marks.push(kind),
    });
    const init = { method: 'POST', body: JSON.stringify({ stream: true }) };

    const rateLimited = await target.fetch('/api/backends/chat-completions/generate', init);
    assert.equal(rateLimited.status, 429);

    const empty = await target.fetch('/api/backends/chat-completions/generate', init);
    assert.equal(empty.status, 200);
    assert.equal(await readText(empty), '');

    await assert.rejects(
        () => target.fetch('/api/backends/chat-completions/generate', init),
        error => error === networkError,
    );
    assert.deepEqual(marks, []);
});

test('fetch interceptor rechecks eligibility after a pending response returns', async () => {
    let resolveFetch;
    let enabled = true;
    const marks = [];
    const target = {
        location: { href: 'https://example.test/' },
        fetch() {
            return new Promise(resolve => { resolveFetch = resolve; });
        },
    };
    installGenerationFetchInterceptor(target, {
        shouldIntercept: () => enabled,
        on524: kind => marks.push(kind),
    });
    const init = { method: 'POST', body: JSON.stringify({ stream: true }) };

    const pending = target.fetch('/api/backends/chat-completions/generate', init);
    enabled = false;
    resolveFetch(new Response('timeout', { status: 524 }));
    const response = await pending;

    assert.equal(response.status, 524);
    assert.equal(await response.text(), 'timeout');
    assert.deepEqual(marks, []);
});

test('fetch interceptor announces only eligible streaming requests at dispatch time', async () => {
    let enabled = true;
    let starts = 0;
    const target = {
        location: { href: 'https://example.test/' },
        fetch: async () => new Response('ok'),
    };
    installGenerationFetchInterceptor(target, {
        shouldIntercept: () => enabled,
        onRequestStarted: () => { starts += 1; },
        on524: () => {},
    });

    await target.fetch('/api/backends/chat-completions/generate', {
        method: 'POST',
        body: JSON.stringify({ stream: true }),
    });
    await target.fetch('/api/backends/chat-completions/generate', {
        method: 'POST',
        body: JSON.stringify({ stream: false }),
    });
    enabled = false;
    await target.fetch('/api/backends/chat-completions/generate', {
        method: 'POST',
        body: JSON.stringify({ stream: true }),
    });

    assert.equal(starts, 1);
});
