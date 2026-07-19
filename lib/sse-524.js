/**
 * Error injected into SillyTavern's streaming reader after an explicit 524.
 * SillyTavern treats it as a failed stream, so Auto Continue is not triggered.
 */
export class Upstream524StreamError extends Error {
    constructor(message = 'Upstream returned HTTP 524.') {
        super(message);
        this.name = 'Upstream524StreamError';
        this.status = 524;
    }
}

/**
 * Split complete SSE events from an arbitrary text buffer.
 * Returned events retain their original blank-line delimiter.
 *
 * @param {string} buffer
 * @returns {{ events: string[], remainder: string }}
 */
export function splitCompleteSseEvents(buffer) {
    const events = [];
    const delimiter = /\r?\n\r?\n/g;
    let cursor = 0;
    let match;

    while ((match = delimiter.exec(buffer)) !== null) {
        const end = match.index + match[0].length;
        events.push(buffer.slice(cursor, end));
        cursor = end;
    }

    return { events, remainder: buffer.slice(cursor) };
}

/**
 * Check one SSE event for a structured error.status value of 524.
 * Error message text is deliberately ignored.
 *
 * @param {string} eventText
 * @returns {boolean}
 */
export function isStructured524SseEvent(eventText) {
    const dataLines = eventText
        .split(/\r?\n/)
        .filter(line => line.startsWith('data:'))
        .map(line => line.slice(5).trimStart());

    if (dataLines.length === 0) {
        return false;
    }

    const data = dataLines.join('\n').trim();
    if (!data || data === '[DONE]') {
        return false;
    }

    try {
        const parsed = JSON.parse(data);
        return Number(parsed?.error?.status) === 524;
    } catch {
        return false;
    }
}

/**
 * Replace a direct HTTP 524 with a successful-looking SSE response whose body
 * fails when read. This lets SillyTavern initialize and then cleanly stop its
 * StreamingProcessor without interpreting the 524 as a successful generation.
 *
 * @param {Response} response
 * @returns {Response}
 */
export function createControlled524Response(response) {
    const headers = new Headers(response.headers);
    headers.set('content-type', 'text/event-stream; charset=utf-8');
    headers.set('cache-control', 'no-cache, no-transform');

    const stream = new ReadableStream({
        start(controller) {
            controller.error(new Upstream524StreamError());
        },
    });

    return new Response(stream, {
        status: 200,
        statusText: 'OK',
        headers,
    });
}

/**
 * Pass an SSE response through unchanged until a structured 524 event appears.
 * The 524 event itself is not forwarded; the transformed stream fails instead.
 *
 * @param {Response} response
 * @param {() => boolean|void} on524 Return false to pass the 524 event through unchanged.
 * @returns {Response}
 */
export function wrapSseResponseFor524(response, on524) {
    if (!response.body) {
        return response;
    }

    const decoder = new TextDecoder();
    const encoder = new TextEncoder();
    let buffer = '';
    let marked = false;

    const markAndThrow = () => {
        if (!marked) {
            const accepted = on524();
            if (accepted === false) return false;
            marked = true;
        }
        throw new Upstream524StreamError();
    };

    const transformer = new TransformStream({
        transform(chunk, controller) {
            buffer += decoder.decode(chunk, { stream: true });
            const split = splitCompleteSseEvents(buffer);
            buffer = split.remainder;

            for (const eventText of split.events) {
                if (isStructured524SseEvent(eventText)) {
                    if (markAndThrow() === false) {
                        controller.enqueue(encoder.encode(eventText));
                        continue;
                    }
                }
                controller.enqueue(encoder.encode(eventText));
            }
        },
        flush(controller) {
            buffer += decoder.decode();
            if (buffer && isStructured524SseEvent(buffer)) {
                if (markAndThrow() === false) {
                    controller.enqueue(encoder.encode(buffer));
                    return;
                }
            }
            if (buffer) {
                controller.enqueue(encoder.encode(buffer));
            }
        },
    });

    const headers = new Headers(response.headers);
    return new Response(response.body.pipeThrough(transformer), {
        status: response.status,
        statusText: response.statusText,
        headers,
    });
}
