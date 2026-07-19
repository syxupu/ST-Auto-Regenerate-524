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
    saveSettingsDebounced,
    setExternalAbortController,
    setSendButtonState,
    stopGeneration,
    this_chid,
} from '/script.js';
import { extension_settings } from '/scripts/extensions.js';
import { selected_group } from '/scripts/group-chats.js';
import { power_user } from '/scripts/power-user.js';

import { installGenerationFetchInterceptor } from './lib/fetch-interceptor.js';
import { getStrings } from './lib/i18n.js';
import { AutoRegenerate524Controller } from './lib/retry-controller.js';
import { createRuntimeStatusRelay } from './lib/runtime-status.js';
import { ensureSettingsStore } from './lib/settings.js';
import { mountSettingsPanel } from './lib/settings-ui.js';

const INSTANCE_KEY = Symbol.for('ST-Auto-Regenerate-524.instance');

if (!globalThis[INSTANCE_KEY]) {
    const settingsResult = ensureSettingsStore(extension_settings);
    const settings = settingsResult.settings;
    if (settingsResult.changed) saveSettingsDebounced();
    const runtimeStatusRelay = createRuntimeStatusRelay();

    const getCurrentStrings = () => getStrings(
        settings.language,
        document.documentElement.lang || navigator.language || 'en',
    );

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
        getSettings: () => settings,
        onStatusChange: status => runtimeStatusRelay.publish(status),
        notifyRetry: (attempt, delayMs, failureKind, noOutputTimeoutMs) => {
            const strings = getCurrentStrings();
            globalThis.toastr?.info(strings.retryNotice({
                attempt,
                seconds: Math.max(1, Math.round(delayMs / 1000)),
                reason: failureKind,
                timeoutSeconds: Math.max(0, Math.round(noOutputTimeoutMs / 1000)),
            }), strings.toastTitle, {
                timeOut: 4000,
                extendedTimeOut: 1000,
            });
        },
        notifyExhausted: maxRetries => {
            const strings = getCurrentStrings();
            globalThis.toastr?.warning(
                strings.exhaustedNotice({ maxRetries }),
                strings.toastTitle,
                { timeOut: 5000, extendedTimeOut: 1000 },
            );
        },
    });

    controller.install();

    const uninstallFetchInterceptor = installGenerationFetchInterceptor(globalThis, {
        shouldIntercept: () => controller.canInterceptRequest(),
        onRequestStarted: () => controller.onRequestStarted(),
        on524: failureKind => controller.mark524(failureKind),
    });

    const instance = {
        controller,
        uninstallFetchInterceptor,
        settings,
        settingsUi: null,
        unsubscribeRuntimeStatus: null,
    };
    globalThis[INSTANCE_KEY] = instance;

    void mountSettingsPanel({
        settings,
        onSettingsChanged: () => {
            saveSettingsDebounced();
            controller.onSettingsChanged();
        },
    }).then(settingsUi => {
        if (globalThis[INSTANCE_KEY] === instance) {
            instance.settingsUi = settingsUi;
            instance.unsubscribeRuntimeStatus = runtimeStatusRelay.subscribe(
                status => settingsUi.setRuntimeStatus(status),
            );
        } else {
            settingsUi.cleanup();
        }
    });

    globalThis.addEventListener('pagehide', () => {
        controller.cancel('pagehide');
        controller.uninstall();
        uninstallFetchInterceptor();
        instance.unsubscribeRuntimeStatus?.();
        instance.settingsUi?.cleanup();
        delete globalThis[INSTANCE_KEY];
    }, { once: true });

    console.info('[ST-Auto-Regenerate-524] Extension loaded.');
}
