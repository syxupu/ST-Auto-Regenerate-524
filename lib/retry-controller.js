export const RETRY_DELAY_MS = 3000;
const ELIGIBLE_TYPES = new Set(['normal', 'regenerate']);

function createDeferred() {
    let resolve;
    const promise = new Promise(res => { resolve = res; });
    return { promise, resolve };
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
        this.delayMs = dependencies.delayMs ?? RETRY_DELAY_MS;
        this.session = null;
        this.activeAttempt = null;
        this.installed = false;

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

    targetMatches(session = this.session) {
        if (!session || this.dependencies.getGroupId()) return false;
        const target = this.getTarget();
        return String(target.chatId) === String(session.target.chatId)
            && String(target.characterId) === String(session.target.characterId);
    }

    isEligible(type, options, dryRun) {
        return ELIGIBLE_TYPES.has(type)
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
        };
    }

    onGenerationStarted(type, options = {}, dryRun = false) {
        if (this.session?.runnerActive) {
            const expected = this.session.expectedAttempt;
            if (this.isIgnorableBackgroundGeneration(type, options, dryRun)) {
                return;
            }
            if (!expected || !this.isEligible(type, options, dryRun) || !this.targetMatches()) {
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

        if (!this.isEligible(type, options, dryRun)) {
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
        this.cancel('manual-stop');
    }

    onChatChanged() {
        this.cancel('chat-changed');
    }

    canInterceptRequest() {
        return Boolean(
            this.activeAttempt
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

    cancel(reason = 'cancelled') {
        const session = this.session;
        if (!session || session.abortController.signal.aborted) return;
        const shouldStopCore = reason !== 'manual-stop'
            && this.activeAttempt?.session === session
            && typeof this.dependencies.stopGeneration === 'function';
        session.abortController.abort(reason);
        this.restoreAutoContinue(session);
        session.expectedAttempt?.resolve(null);
        session.expectedAttempt = null;

        if (this.activeAttempt?.session === session) {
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
        this.restoreAutoContinue(session);
        if (session.runnerActive) {
            this.restoreUi();
        }
        this.session = null;
        this.activeAttempt = null;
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
                await this.deleteOwnedFailedReply(failedAttempt);
                if (session.abortController.signal.aborted || !this.targetMatches(session)) break;

                session.retryCount += 1;
                this.dependencies.notifyRetry(session.retryCount);
                this.dependencies.setSendButtonState(true);
                this.dependencies.deactivateSendButtons();

                const shouldRetry = await abortableDelay(this.delayMs, session.abortController.signal);
                if (!shouldRetry || !this.targetMatches(session)) break;

                const next = await this.waitForExpectedAttempt(session);
                const generationAbort = this.createGenerationAbortController(session);
                this.dependencies.setExternalAbortController?.(generationAbort.controller);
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
