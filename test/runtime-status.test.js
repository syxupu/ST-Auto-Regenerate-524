import assert from 'node:assert/strict';
import test from 'node:test';

import {
    createRuntimeStatusRelay,
    getRuntimeElapsedSeconds,
    normalizeRuntimeStatus,
} from '../lib/runtime-status.js';

test('runtime status relay gives a late subscriber the latest phase', () => {
    const relay = createRuntimeStatusRelay();
    relay.publish({ phase: 'countdown', attempt: 2, startedAt: 1000, delayMs: 7000 });

    const received = [];
    const unsubscribe = relay.subscribe(status => received.push(status));

    assert.deepEqual(received, [{
        phase: 'countdown',
        attempt: 2,
        startedAt: 1000,
        delayMs: 7000,
    }]);

    unsubscribe();
    relay.publish({ phase: 'generating', attempt: 2, startedAt: 8000 });
    assert.equal(received.length, 1);
});

test('countdown elapsed time is floored and capped while request time is unbounded', () => {
    const countdown = normalizeRuntimeStatus({
        phase: 'countdown',
        attempt: 1,
        startedAt: 1000,
        delayMs: 3000,
    });
    assert.equal(getRuntimeElapsedSeconds(countdown, 2999), 1);
    assert.equal(getRuntimeElapsedSeconds(countdown, 9000), 3);

    const generating = normalizeRuntimeStatus({
        phase: 'generating',
        attempt: 1,
        startedAt: 1000,
    });
    assert.equal(getRuntimeElapsedSeconds(generating, 12500), 11);
});

test('invalid and completed runtime states normalize to idle', () => {
    assert.deepEqual(normalizeRuntimeStatus(null), {
        phase: 'idle',
        attempt: 0,
        startedAt: null,
    });
    assert.deepEqual(normalizeRuntimeStatus({ phase: 'unknown', attempt: 99 }), {
        phase: 'idle',
        attempt: 0,
        startedAt: null,
    });
});
