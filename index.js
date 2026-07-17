import {
    Generate,
    activateSendButtons,
    chat,
    deactivateSendButtons,
    deleteLastMessage,
    eventSource,
    event_types,
    getCurrentChatId,
    saveChatConditional,
    setExternalAbortController,
    setSendButtonState,
    stopGeneration,
    this_chid,
} from '/script.js';
import { selected_group } from '/scripts/group-chats.js';
import { power_user } from '/scripts/power-user.js';

import { installGenerationFetchInterceptor } from './lib/fetch-interceptor.js';
import { AutoRegenerate524Controller } from './lib/retry-controller.js';

const INSTANCE_KEY = Symbol.for('ST-Auto-Regenerate-524.instance');

if (!globalThis[INSTANCE_KEY]) {
    const controller = new AutoRegenerate524Controller({
        eventSource,
        eventTypes: event_types,
        generate: (type, options) => Generate(type, options),
        activateSendButtons,
        deactivateSendButtons,
        setExternalAbortController,
        setSendButtonState,
        stopGeneration,
        deleteLastMessage,
        saveChatConditional,
        getChat: () => chat,
        getChatId: () => getCurrentChatId(),
        getCharacterId: () => this_chid,
        getGroupId: () => selected_group,
        getAutoContinueEnabled: () => power_user.auto_continue.enabled,
        setAutoContinueEnabled: value => { power_user.auto_continue.enabled = value; },
        notifyRetry: (attempt) => {
            const language = document.documentElement.lang || navigator.language || 'en';
            const isChinese = language.toLowerCase().startsWith('zh');
            const message = isChinese
                ? `上游返回 524，3 秒后进行第 ${attempt} 次自动重新生成。`
                : `Upstream returned 524. Automatic Regenerate attempt ${attempt} starts in 3 seconds.`;

            globalThis.toastr?.info(message, 'Auto Regenerate', {
                timeOut: 3000,
                extendedTimeOut: 1000,
            });
        },
    });

    controller.install();

    const uninstallFetchInterceptor = installGenerationFetchInterceptor(globalThis, {
        shouldIntercept: () => controller.canInterceptRequest(),
        on524: failureKind => controller.mark524(failureKind),
    });

    globalThis[INSTANCE_KEY] = { controller, uninstallFetchInterceptor };
    globalThis.addEventListener('pagehide', () => {
        controller.cancel('pagehide');
        uninstallFetchInterceptor();
        delete globalThis[INSTANCE_KEY];
    }, { once: true });

    console.info('[ST-Auto-Regenerate-524] Extension loaded.');
}
