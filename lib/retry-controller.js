import { createIdleRuntimeStatus, normalizeRuntimeStatus, RUNTIME_PHASES } from './runtime-status.js';

export const RETRY_DELAY_MS = 3000;
export const NO_OUTPUT_TIMEOUT_MS = 60000;
const ELIGIBLE_TYPES = new Set(['normal', 'regenerate']);

function createDeferred() {
    let resolve;
    const promise = new Promise(res => { resolve = res; });
    return { promise, resolve };
}

function hasVisibleText(value) {
    const text = typeof value === 'string' ? value.trim() : '';
    return Boolean(text && text !== '...');
}

export function hasVisibleAttemptOutput(attempt, chat) {
    const lastMessage = chat?.at?.(-1);
    if (!lastMessage || lastMessage === attempt?.startLastMessage || lastMessage.is_user !== false) {
        return false;
    }

    return hasVisibleText(lastMessage.mes) || hasVisibleText(lastMessage.extra?.reasoning);
}

export function abortableDelay(milliseconds, signal) {
    return new Promise(resolve => {
        let timer;
        const finish = value => {
            clearTimeout(timer);
            signal?.removeEventListener('abort', onAbort);
            resolve(value);
        };
        const onAbort = () => finish(false);

        if (signal?.aborted) {
            resolve(false);
            return;
        }

        timer = setTimeout(() => finish(true), milliseconds);
        signal?.addEventListener('abort', onAbort, { once: true });
    });
}

export class AutoRegenerate524Controller {
    constructor(dependencies) {
        this.dependencies = dependencies;
        this.session = null;
        this.activeAttempt = null;
        this.internalStopAttempt = null;
        this.installed = false;
        this.runtimeStatus = createIdleRuntimeStatus();

        this.onGenerationStarted = this.onGenerationStarted.bind(this);
        this.onGenerationEnded = this.onGenerationEnded.bind(this);
        this.onGenerationStopped = this.onGenerationStopped.bind(this);
        this.onChatChanged = this.onChatChanged.bind(this);
    }

    install() {
        if (this.installed) return;
        const { eventSource, eventTypes } = this.dependencies;
        eventSource.on(eventTypes.GENERATION_STARTED, this.onGenerationStarted);
        eventSource.on(eventTypes.GENERATION_ENDED, this.onGenerationEnded);
        eventSource.on(eventTypes.GENERATION_STOPPED, this.onGenerationStopped);
        eventSource.on(eventTypes.CHAT_CHANGED, this.onChatChanged);
        this.installed = true;
        this.dependencies.onStatusChange?.(this.runtimeStatus);
    }

    uninstall() {
        if (!this.installed) return;
        const { eventSource, eventTypes } = this.dependencies;
        eventSource.removeListener(eventTypes.GENERATION_STARTED, this.onGenerationStarted);
        eventSource.removeListener(eventTypes.GENERATION_ENDED, this.onGenerationEnded);
        eventSource.removeListener(eventTypes.GENERATION_STOPPED, this.onGenerationStopped);
        eventSource.removeListener(eventTypes.CHAT_CHANGED, this.onChatChanged);
        this.cancel('uninstall');
        this.installed = false;
    }

    getTarget() {
        return {
            chatId: this.dependencies.getChatId(),
            characterId: this.dependencies.getCharacterId(),
        };
    }

    getNow() {
        return typeof this.dependencies.now === 'function'
            ? this.dependencies.now()
            : Date.now();
    }

    publishStatus(status) {
        const next = normalizeRuntimeStatus(status);
        const current = this.runtimeStatus;
        const unchanged = current.phase === next.phase
            && current.attempt === next.attempt
            && current.startedAt === next.startedAt
            && current.delayMs === next.delayMs;
        if (unchanged) return;

        this.runtimeStatus = next;
        this.dependencies.onStatusChange?.(next);
    }

    publishIdleStatus() {
        if (this.runtimeStatus.phase === RUNTIME_PHASES.IDLE) return;
        this.publishStatus(createIdleRuntimeStatus());
    }

    isEnabled() {
        return this.dependencies.getSettings?.()?.enabled !== false;
    }

    getRetryDelayMs() {
        if (Number.isFinite(this.dependencies.delayMs)) {
            return Math.max(0, this.dependencies.delayMs);
        }
        const configuredSeconds = Number(this.dependencies.getSettings?.()?.retryDelaySeconds);
        if (Number.isFinite(configuredSeconds)) {
            return Math.max(1, Math.trunc(configuredSeconds)) * 1000;
        }
        return RETRY_DELAY_MS;
    }

    getNoOutputTimeoutMs() {
        if (Number.isFinite(this.dependencies.noOutputTimeoutMs)) {
            return Math.max(0, this.dependencies.noOutputTimeoutMs);
        }
        const configuredSeconds = Number(this.dependencies.getSettings?.()?.noOutputTimeoutSeconds);
        if (Number.isFinite(configuredSeconds)) {
            return Math.max(0, Math.trunc(configuredSeconds)) * 1000;
        }
        return NO_OUTPUT_TIMEOUT_MS;
    }

    getWatchdogNow() {
        return typeof this.dependencies.watchdogNow === 'function'
            ? this.dependencies.watchdogNow()
            : Date.now();
    }

    getOutputPollMs() {
        const configured = Number(this.dependencies.outputPollMs);
        return Number.isFinite(configured) ? Math.max(1, configured) : 250;
    }

    getMaxRetries() {
        const configured = Number(this.dependencies.getSettings?.()?.maxRetries);
        return Number.isFinite(configured) ? Math.max(0, Math.trunc(configured)) : 0;
    }

    targetMatches(session = this.session) {
        if (!session || this.dependencies.getGroupId()) return false;
        const target = this.getTarget();
        return String(target.chatId) === String(session.target.chatId)
            && String(target.characterId) === String(session.target.characterId);
    }

    isEligible(type, options, dryRun) {
        return this.isEnabled()
            && ELIGIBLE_TYPES.has(type)
            && !dryRun
            && !options?.automatic_trigger
            && !this.dependencies.getGroupId()
            && this.dependencies.getCharacterId() !== undefined;
    }

    isIgnorableBackgroundGeneration(type, options, dryRun) {
        return Boolean(dryRun || options?.automatic_trigger || type === 'quiet');
    }

    createAttempt(session, type) {
        const chat = this.dependencies.getChat();
        const done = createDeferred();
        return {
            session,
            type,
            failureKind: null,
            startLastMessage: chat.at(-1),
            done,
            ended: false,
            outputWatchdog: null,
            outputMonitoringStarted: false,
            outputReceived: false,
            noOutputTimeoutMs: 0,
        };
    }

    clearOutputWatchdog(attempt) {
        if (!attempt?.outputWatchdog) return;
        clearTimeout(attempt.outputWatchdog.timer);
        attempt.outputWatchdog = null;
    }

    startOutputWatchdog(attempt) {
        if (!attempt || attempt.outputMonitoringStarted || attempt.ended) return false;
        attempt.outputMonitoringStarted = true;
        const timeoutMs = this.getNoOutputTimeoutMs();
        attempt.noOutputTimeoutMs = timeoutMs;
        if (timeoutMs <= 0) return false;

        const watchdog = {
            deadline: this.getWatchdogNow() + timeoutMs,
            timer: null,
        };
        attempt.outputWatchdog = watchdog;

        const check = () => {
            if (attempt.outputWatchdog !== watchdog
                || attempt !== this.activeAttempt
                || attempt.session !== this.session
                || attempt.ended
                || attempt.session.abortController.signal.aborted
                || !this.targetMatches(attempt.session)) {
                this.clearOutputWatchdog(attempt);
                return;
            }

            if (hasVisibleAttemptOutput(attempt, this.dependencies.getChat())) {
                attempt.outputReceived = true;
                this.clearOutputWatchdog(attempt);
                return;
            }

            const remaining = watchdog.deadline - this.getWatchdogNow();
            if (remaining <= 0) {
                this.handleNoOutputTimeout(attempt);
                return;
            }

            watchdog.timer = setTimeout(check, Math.min(this.getOutputPollMs(), remaining));
        };

        check();
        return true;
    }

    onRequestStarted() {
        if (!this.canInterceptRequest()) return false;
        return this.startOutputWatchdog(this.activeAttempt);
    }

    handleNoOutputTimeout(attempt) {
        if (attempt !== this.activeAttempt || attempt.ended || !this.canInterceptRequest()) return;
        this.clearOutputWatchdog(attempt);
        attempt.failureKind = 'no-output-timeout';
        this.suppressAutoContinue(attempt.session);
        this.internalStopAttempt = attempt;
        this.dependencies.stopGeneration?.();
    }

    onGenerationStarted(type, options = {}, dryRun = false) {
        const eligible = this.isEligible(type, options, dryRun);
        if (eligible) {
            this.dependencies.ensureStreaming?.();
        }

        if (this.session?.runnerActive) {
            const expected = this.session.expectedAttempt;
            if (this.isIgnorableBackgroundGeneration(type, options, dryRun)) {
                return;
            }
            if (!expected || !eligible || !this.targetMatches()) {
                this.cancel('unexpected-generation');
                return;
            }

            const attempt = this.createAttempt(this.session, type);
            this.restoreAutoContinue(this.session);
            this.activeAttempt = attempt;
            this.session.expectedAttempt = null;
            expected.resolve(attempt);
            return;
        }

        if (!eligible) {
            this.cancel('ineligible-generation');
            return;
        }

        if (this.session) {
            this.cancel('replaced-generation');
        }

        const session = {
            target: this.getTarget(),
            abortController: new AbortController(),
            generationAbortController: null,
            autoContinueSuppressed: false,
            autoContinuePrevious: undefined,
            retryCount: 0,
            runnerActive: false,
            expectedAttempt: null,
        };
        this.session = session;
        this.activeAttempt = this.createAttempt(session, type);
    }

    onGenerationEnded() {
        const attempt = this.activeAttempt;
        if (!attempt) return;

        this.completeAttempt(attempt);
    }

    completeAttempt(attempt) {
        if (!attempt || attempt !== this.activeAttempt) return;

        this.clearOutputWatchdog(attempt);
        this.activeAttempt = null;
        attempt.ended = true;
        attempt.done.resolve(attempt);

        const session = attempt.session;
        if (session !== this.session || session.abortController.signal.aborted) {
            this.finishSession(session);
            return;
        }

        if (session.runnerActive) {
            return;
        }

        if (attempt.failureKind) {
            session.runnerActive = true;
            void this.runRetryLoop(session, attempt);
        } else {
            this.finishSession(session);
        }
    }

    onGenerationStopped() {
        const internalAttempt = this.internalStopAttempt;
        if (internalAttempt) {
            this.internalStopAttempt = null;
            if (this.activeAttempt === internalAttempt) {
                this.completeAttempt(internalAttempt);
            }
            return;
        }
        this.cancel('manual-stop');
    }

    onChatChanged() {
        this.cancel('chat-changed');
    }

    canInterceptRequest() {
        return Boolean(
            this.isEnabled()
            && this.activeAttempt
            && this.activeAttempt.session === this.session
            && !this.session?.abortController.signal.aborted
            && this.targetMatches(),
        );
    }

    mark524(kind) {
        if (!this.canInterceptRequest()) return false;
        if (!this.activeAttempt.failureKind) {
            this.activeAttempt.failureKind = kind;
            this.suppressAutoContinue(this.activeAttempt.session);
        }
        return true;
    }

    onSettingsChanged() {
        if (this.isEnabled()) return;
        const session = this.session;
        const shouldStopAutomaticRetry = Boolean(
            session?.runnerActive
            && this.activeAttempt?.session === session,
        );
        this.cancel('disabled', { stopCore: shouldStopAutomaticRetry });
    }

    suppressAutoContinue(session) {
        const { getAutoContinueEnabled, setAutoContinueEnabled } = this.dependencies;
        if (session.autoContinueSuppressed
            || typeof getAutoContinueEnabled !== 'function'
            || typeof setAutoContinueEnabled !== 'function') {
            return;
        }

        session.autoContinuePrevious = Boolean(getAutoContinueEnabled());
        session.autoContinueSuppressed = true;
        if (session.autoContinuePrevious) {
            setAutoContinueEnabled(false);
        }
    }

    restoreAutoContinue(session) {
        if (!session?.autoContinueSuppressed) return;
        if (session.autoContinuePrevious && typeof this.dependencies.setAutoContinueEnabled === 'function') {
            this.dependencies.setAutoContinueEnabled(true);
        }
        session.autoContinueSuppressed = false;
        session.autoContinuePrevious = undefined;
    }

    cancel(reason = 'cancelled', options = {}) {
        const session = this.session;
        if (!session || session.abortController.signal.aborted) return;
        const defaultStopCore = reason !== 'manual-stop'
            && this.activeAttempt?.session === session;
        const shouldStopCore = (options.stopCore ?? defaultStopCore)
            && typeof this.dependencies.stopGeneration === 'function';
        session.abortController.abort(reason);
        this.publishIdleStatus();
        this.restoreAutoContinue(session);
        session.expectedAttempt?.resolve(null);
        session.expectedAttempt = null;

        if (this.activeAttempt?.session === session) {
            this.clearOutputWatchdog(this.activeAttempt);
            this.activeAttempt.ended = true;
            this.activeAttempt.done.resolve(this.activeAttempt);
            this.activeAttempt = null;
        }

        if (shouldStopCore) {
            this.dependencies.stopGeneration();
        }

        if (session.runnerActive) {
            this.restoreUi();
        } else {
            this.session = null;
        }
    }

    restoreUi() {
        this.dependencies.setSendButtonState(false);
        this.dependencies.activateSendButtons();
    }

    finishSession(session) {
        if (session !== this.session) return;
        this.publishIdleStatus();
        this.restoreAutoContinue(session);
        if (session.runnerActive) {
            this.restoreUi();
        }
        this.session = null;
        this.activeAttempt = null;
        if (this.internalStopAttempt?.session === session) {
            this.internalStopAttempt = null;
        }
    }

    async deleteOwnedFailedReply(attempt) {
        if (!this.targetMatches(attempt.session)) return;
        const chat = this.dependencies.getChat();
        const lastMessage = chat.at(-1);
        const ownsLastAssistant = lastMessage
            && lastMessage !== attempt.startLastMessage
            && lastMessage.is_user === false;

        if (!ownsLastAssistant) return;
        await this.dependencies.deleteLastMessage();
        await this.dependencies.saveChatConditional();
    }

    async waitForExpectedAttempt(session) {
        const expected = createDeferred();
        session.expectedAttempt = expected;
        const signal = session.abortController.signal;
        const promise = new Promise(resolve => {
            const onAbort = () => resolve(null);
            if (signal.aborted) {
                resolve(null);
                return;
            }
            signal.addEventListener('abort', onAbort, { once: true });
            expected.promise.then(value => {
                signal.removeEventListener('abort', onAbort);
                resolve(value);
            });
        });

        return { expected, promise };
    }

    createGenerationAbortController(session) {
        const generationAbortController = new AbortController();
        const sessionSignal = session.abortController.signal;
        const abortGeneration = () => {
            if (!generationAbortController.signal.aborted) {
                generationAbortController.abort(sessionSignal.reason);
            }
        };

        if (sessionSignal.aborted) {
            abortGeneration();
        } else {
            sessionSignal.addEventListener('abort', abortGeneration, { once: true });
        }

        session.generationAbortController = generationAbortController;
        return {
            controller: generationAbortController,
            dispose: () => {
                sessionSignal.removeEventListener('abort', abortGeneration);
                if (session.generationAbortController === generationAbortController) {
                    session.generationAbortController = null;
                }
            },
        };
    }

    async runRetryLoop(session, initialFailure) {
        let failedAttempt = initialFailure;

        try {
            while (failedAttempt?.failureKind && !session.abortController.signal.aborted) {
                if (!this.targetMatches(session)) break;

                const maxRetries = this.getMaxRetries();
                if (maxRetries > 0 && session.retryCount >= maxRetries) {
                    await this.deleteOwnedFailedReply(failedAttempt);
                    this.dependencies.notifyExhausted?.(maxRetries);
                    break;
                }

                await this.deleteOwnedFailedReply(failedAttempt);
                if (session.abortController.signal.aborted || !this.targetMatches(session)) break;

                session.retryCount += 1;
                const retryDelayMs = this.getRetryDelayMs();
                this.publishStatus({
                    phase: RUNTIME_PHASES.COUNTDOWN,
                    attempt: session.retryCount,
                    startedAt: this.getNow(),
                    delayMs: retryDelayMs,
                });
                this.dependencies.notifyRetry(
                    session.retryCount,
                    retryDelayMs,
                    failedAttempt.failureKind,
                    failedAttempt.noOutputTimeoutMs,
                );
                this.dependencies.setSendButtonState(true);
                this.dependencies.deactivateSendButtons();

                const shouldRetry = await abortableDelay(retryDelayMs, session.abortController.signal);
                if (!shouldRetry || !this.targetMatches(session)) break;

                const next = await this.waitForExpectedAttempt(session);
                const generationAbort = this.createGenerationAbortController(session);
                this.dependencies.setExternalAbortController?.(generationAbort.controller);
                this.publishStatus({
                    phase: RUNTIME_PHASES.GENERATING,
                    attempt: session.retryCount,
                    startedAt: this.getNow(),
                });
                const generationPromise = Promise.resolve()
                    .then(() => this.dependencies.generate('regenerate', { signal: generationAbort.controller.signal }));
                const attempt = await Promise.race([
                    next.promise,
                    generationPromise.then(() => null, () => null),
                ]);

                if (!attempt) {
                    await generationPromise.catch(() => {});
                    generationAbort.dispose();
                    break;
                }

                await Promise.all([generationPromise.catch(() => {}), attempt.done.promise]);
                generationAbort.dispose();
                failedAttempt = attempt;
            }
        } finally {
            this.finishSession(session);
        }
    }
}
