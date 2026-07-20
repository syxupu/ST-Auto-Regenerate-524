/**
 * Keep SillyTavern's Chat Completions request in streaming mode so that
 * server-side SSE heartbeats can reach the browser before the model answers.
 */
export function ensureStreamingEnabled({
    chatCompletionSettings,
    streamToggle = null,
    saveSettings = null,
} = {}) {
    if (!chatCompletionSettings || typeof chatCompletionSettings !== 'object') {
        return false;
    }

    const changed = chatCompletionSettings.stream_openai !== true;
    chatCompletionSettings.stream_openai = true;

    if (streamToggle && streamToggle.checked !== true) {
        streamToggle.checked = true;
    }

    if (changed && typeof saveSettings === 'function') {
        saveSettings();
    }

    return changed;
}
