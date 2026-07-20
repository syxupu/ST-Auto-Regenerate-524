import { getStrings } from './i18n.js';
import {
    createIdleRuntimeStatus,
    getRuntimeElapsedSeconds,
    normalizeRuntimeStatus,
    RUNTIME_PHASES,
} from './runtime-status.js';
import { normalizeSettings, SETTINGS_LIMITS } from './settings.js';

const PANEL_ID = 'auto_regenerate_524_settings';

function createElement(tagName, className) {
    const element = document.createElement(tagName);
    if (className) element.className = className;
    return element;
}

function createNumberRow(id, limits) {
    const row = createElement('label', 'ar524-row');
    row.htmlFor = id;

    const text = createElement('span', 'ar524-label');
    const input = createElement('input', 'text_pole ar524-number');
    input.id = id;
    input.type = 'number';
    input.min = String(limits.min);
    input.max = String(limits.max);
    input.step = '1';

    row.append(text, input);
    return { row, text, input };
}

function createLanguageRow() {
    const row = createElement('label', 'ar524-row');
    row.htmlFor = 'ar524_language';

    const text = createElement('span', 'ar524-label');
    const select = createElement('select', 'text_pole ar524-language');
    select.id = 'ar524_language';

    for (const value of ['auto', 'zh', 'en']) {
        const option = document.createElement('option');
        option.value = value;
        select.append(option);
    }

    row.append(text, select);
    return { row, text, select };
}

function getDocumentLanguage() {
    return document.documentElement.lang || navigator.language || 'en';
}

async function findSettingsHost() {
    for (let attempt = 0; attempt < 20; attempt += 1) {
        const host = document.getElementById('extensions_settings')
            || document.getElementById('extensions_settings2');
        if (host) return host;
        await new Promise(resolve => setTimeout(resolve, 100));
    }
    return null;
}

export async function mountSettingsPanel({ settings, onSettingsChanged }) {
    document.getElementById(PANEL_ID)?.remove();
    const host = await findSettingsHost();
    if (!host) {
        console.warn('[ST-Auto-Regenerate-524] Extensions settings container was not found.');
        return { cleanup() {}, refresh() {}, setRuntimeStatus() {} };
    }

    const panel = createElement('div', 'inline-drawer');
    panel.id = PANEL_ID;

    const header = createElement('div', 'inline-drawer-toggle inline-drawer-header');
    const title = document.createElement('b');
    const drawerIcon = createElement('div', 'inline-drawer-icon fa-solid fa-circle-chevron-down down');
    header.append(title, drawerIcon);

    const content = createElement('div', 'inline-drawer-content ar524-content');

    const enabledRow = createElement('label', 'ar524-check-row');
    enabledRow.htmlFor = 'ar524_enabled';
    const enabledInput = document.createElement('input');
    enabledInput.id = 'ar524_enabled';
    enabledInput.type = 'checkbox';
    const enabledText = document.createElement('span');
    enabledRow.append(enabledInput, enabledText);

    const forceStreamingRow = createElement('label', 'ar524-check-row');
    forceStreamingRow.htmlFor = 'ar524_force_streaming';
    const forceStreamingInput = document.createElement('input');
    forceStreamingInput.id = 'ar524_force_streaming';
    forceStreamingInput.type = 'checkbox';
    const forceStreamingText = document.createElement('span');
    forceStreamingRow.append(forceStreamingInput, forceStreamingText);
    const forceStreamingHelp = createElement('div', 'ar524-help');

    const runtimeStatusBox = createElement('div', 'ar524-status');
    const runtimeStatusMain = createElement('div', 'ar524-status-main');
    const runtimeStatusElapsed = createElement('div', 'ar524-status-elapsed');
    runtimeStatusMain.setAttribute('aria-live', 'polite');
    runtimeStatusElapsed.setAttribute('aria-live', 'off');
    runtimeStatusBox.append(runtimeStatusMain, runtimeStatusElapsed);

    const noOutputTimeout = createNumberRow(
        'ar524_no_output_timeout',
        SETTINGS_LIMITS.noOutputTimeoutSeconds,
    );
    const noOutputTimeoutHelp = createElement('div', 'ar524-help');
    const delay = createNumberRow('ar524_retry_delay', SETTINGS_LIMITS.retryDelaySeconds);
    const delayHelp = createElement('div', 'ar524-help');
    const retries = createNumberRow('ar524_max_retries', SETTINGS_LIMITS.maxRetries);
    const retriesHelp = createElement('div', 'ar524-help');
    const language = createLanguageRow();
    const costWarning = createElement('div', 'ar524-warning');

    content.append(
        enabledRow,
        forceStreamingRow,
        forceStreamingHelp,
        runtimeStatusBox,
        noOutputTimeout.row,
        noOutputTimeoutHelp,
        delay.row,
        delayHelp,
        retries.row,
        retriesHelp,
        language.row,
        costWarning,
    );
    panel.append(header, content);
    host.append(panel);

    let languageObserver = null;
    let runtimeStatusTimer = null;
    let runtimeStatus = createIdleRuntimeStatus();

    const currentStrings = () => getStrings(settings.language, getDocumentLanguage());

    const renderRuntimeStatus = () => {
        const strings = currentStrings();
        if (runtimeStatus.phase === RUNTIME_PHASES.IDLE) {
            runtimeStatusMain.textContent = strings.statusIdle;
            runtimeStatusElapsed.textContent = '';
            runtimeStatusElapsed.hidden = true;
            runtimeStatusBox.dataset.phase = RUNTIME_PHASES.IDLE;
            return;
        }

        const elapsed = getRuntimeElapsedSeconds(runtimeStatus);
        runtimeStatusElapsed.hidden = false;
        runtimeStatusBox.dataset.phase = runtimeStatus.phase;

        if (runtimeStatus.phase === RUNTIME_PHASES.COUNTDOWN) {
            const total = Math.max(0, Math.ceil(runtimeStatus.delayMs / 1000));
            runtimeStatusMain.textContent = strings.statusCountdown({ attempt: runtimeStatus.attempt });
            runtimeStatusElapsed.textContent = strings.statusCountdownElapsed({ elapsed, total });
            return;
        }

        runtimeStatusMain.textContent = strings.statusGenerating({ attempt: runtimeStatus.attempt });
        runtimeStatusElapsed.textContent = strings.statusGeneratingElapsed({ elapsed });
    };

    const renderText = () => {
        const strings = currentStrings();
        title.textContent = strings.title;
        enabledText.textContent = strings.enabled;
        forceStreamingText.textContent = strings.forceStreaming;
        forceStreamingInput.title = strings.forceStreamingHelp;
        forceStreamingHelp.textContent = strings.forceStreamingHelp;
        noOutputTimeout.text.textContent = strings.noOutputTimeout;
        noOutputTimeout.input.title = strings.noOutputTimeoutHelp;
        noOutputTimeout.input.setAttribute('aria-label', strings.noOutputTimeout);
        noOutputTimeoutHelp.textContent = strings.noOutputTimeoutHelp;
        delay.text.textContent = strings.retryDelay;
        delay.input.title = strings.retryDelayHelp;
        delay.input.setAttribute('aria-label', strings.retryDelay);
        delayHelp.textContent = strings.retryDelayHelp;
        retries.text.textContent = strings.maxRetries;
        retries.input.title = strings.maxRetriesHelp;
        retries.input.setAttribute('aria-label', strings.maxRetries);
        retriesHelp.textContent = strings.maxRetriesHelp;
        language.text.textContent = strings.language;
        language.select.setAttribute('aria-label', strings.language);
        language.select.options[0].textContent = strings.languageAuto;
        language.select.options[1].textContent = strings.languageChinese;
        language.select.options[2].textContent = strings.languageEnglish;
        costWarning.textContent = strings.costWarning;
        renderRuntimeStatus();
    };

    const syncRuntimeStatusTimer = () => {
        clearInterval(runtimeStatusTimer);
        runtimeStatusTimer = null;
        if (runtimeStatus.phase !== RUNTIME_PHASES.IDLE) {
            runtimeStatusTimer = setInterval(renderRuntimeStatus, 1000);
        }
    };

    const setRuntimeStatus = status => {
        runtimeStatus = normalizeRuntimeStatus(status);
        syncRuntimeStatusTimer();
        renderRuntimeStatus();
    };

    const syncLanguageObserver = () => {
        languageObserver?.disconnect();
        languageObserver = null;
        if (settings.language !== 'auto') return;
        languageObserver = new MutationObserver(renderText);
        languageObserver.observe(document.documentElement, {
            attributes: true,
            attributeFilter: ['lang'],
        });
    };

    const refresh = () => {
        enabledInput.checked = settings.enabled;
        forceStreamingInput.checked = settings.forceStreaming;
        noOutputTimeout.input.value = String(settings.noOutputTimeoutSeconds);
        delay.input.value = String(settings.retryDelaySeconds);
        retries.input.value = String(settings.maxRetries);
        language.select.value = settings.language;
        noOutputTimeout.input.disabled = !settings.enabled;
        forceStreamingInput.disabled = !settings.enabled;
        delay.input.disabled = !settings.enabled;
        retries.input.disabled = !settings.enabled;
        renderText();
        syncLanguageObserver();
    };

    const saveNormalizedNumber = (key, input) => {
        const next = normalizeSettings({ ...settings, [key]: input.value });
        Object.assign(settings, next);
        refresh();
        onSettingsChanged(key);
    };

    const onEnabledChange = () => {
        settings.enabled = enabledInput.checked;
        refresh();
        onSettingsChanged('enabled');
    };
    const onForceStreamingChange = () => {
        settings.forceStreaming = forceStreamingInput.checked;
        refresh();
        onSettingsChanged('forceStreaming');
    };
    const onNoOutputTimeoutChange = () => saveNormalizedNumber(
        'noOutputTimeoutSeconds',
        noOutputTimeout.input,
    );
    const onDelayChange = () => saveNormalizedNumber('retryDelaySeconds', delay.input);
    const onRetriesChange = () => saveNormalizedNumber('maxRetries', retries.input);
    const onLanguageChange = () => {
        settings.language = normalizeSettings({ ...settings, language: language.select.value }).language;
        refresh();
        onSettingsChanged('language');
    };

    enabledInput.addEventListener('change', onEnabledChange);
    forceStreamingInput.addEventListener('change', onForceStreamingChange);
    noOutputTimeout.input.addEventListener('change', onNoOutputTimeoutChange);
    delay.input.addEventListener('change', onDelayChange);
    retries.input.addEventListener('change', onRetriesChange);
    language.select.addEventListener('change', onLanguageChange);
    refresh();

    return {
        refresh,
        setRuntimeStatus,
        cleanup() {
            languageObserver?.disconnect();
            clearInterval(runtimeStatusTimer);
            enabledInput.removeEventListener('change', onEnabledChange);
            forceStreamingInput.removeEventListener('change', onForceStreamingChange);
            noOutputTimeout.input.removeEventListener('change', onNoOutputTimeoutChange);
            delay.input.removeEventListener('change', onDelayChange);
            retries.input.removeEventListener('change', onRetriesChange);
            language.select.removeEventListener('change', onLanguageChange);
            panel.remove();
        },
    };
}
