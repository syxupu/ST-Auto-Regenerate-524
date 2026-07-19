export const RUNTIME_PHASES = Object.freeze({
    IDLE: 'idle',
    COUNTDOWN: 'countdown',
    GENERATING: 'generating',
});

const VALID_PHASES = new Set(Object.values(RUNTIME_PHASES));

export function createIdleRuntimeStatus() {
    return Object.freeze({
        phase: RUNTIME_PHASES.IDLE,
        attempt: 0,
        startedAt: null,
    });
}

export function normalizeRuntimeStatus(status) {
    if (!status || !VALID_PHASES.has(status.phase) || status.phase === RUNTIME_PHASES.IDLE) {
        return createIdleRuntimeStatus();
    }

    const attempt = Math.max(1, Math.trunc(Number(status.attempt) || 1));
    const startedAt = Number.isFinite(Number(status.startedAt))
        ? Number(status.startedAt)
        : Date.now();
    const normalized = { phase: status.phase, attempt, startedAt };

    if (status.phase === RUNTIME_PHASES.COUNTDOWN) {
        normalized.delayMs = Math.max(0, Number(status.delayMs) || 0);
    }

    return Object.freeze(normalized);
}

export function getRuntimeElapsedSeconds(status, now = Date.now()) {
    const normalized = normalizeRuntimeStatus(status);
    if (normalized.phase === RUNTIME_PHASES.IDLE) return 0;

    const elapsed = Math.max(0, Math.floor((Number(now) - normalized.startedAt) / 1000));
    if (normalized.phase !== RUNTIME_PHASES.COUNTDOWN) return elapsed;

    const total = Math.max(0, Math.ceil(normalized.delayMs / 1000));
    return Math.min(elapsed, total);
}

export function createRuntimeStatusRelay(initialStatus = createIdleRuntimeStatus()) {
    let current = normalizeRuntimeStatus(initialStatus);
    const listeners = new Set();

    return {
        getCurrent: () => current,
        publish(status) {
            current = normalizeRuntimeStatus(status);
            for (const listener of listeners) listener(current);
        },
        subscribe(listener) {
            listeners.add(listener);
            listener(current);
            return () => listeners.delete(listener);
        },
    };
}
