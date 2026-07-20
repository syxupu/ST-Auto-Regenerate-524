const STRINGS = Object.freeze({
    zh: Object.freeze({
        title: '524 / 无输出自动重新生成',
        enabled: '启用插件',
        forceStreaming: '强制启用 Chat Completions 流式输出',
        forceStreamingHelp: 'SSE 心跳只对流式请求生效。开启后，插件会在页面载入及每次 Normal/Regenerate 前恢复流式输出，避免 Cloudflare 等待上游首包时超时。',
        noOutputTimeout: '无内容自动重新生成时间（秒）',
        noOutputTimeoutHelp: '请求发出后 0–3600 秒内没有可见正文或思维内容则自动重新生成；默认 60，0 表示关闭。修改从下一次请求开始生效。',
        retryDelay: '重新生成等待时间（秒）',
        retryDelayHelp: '请输入 1–3600 之间的整数。',
        maxRetries: '最大自动重新生成次数',
        maxRetriesHelp: '请输入 0–100 之间的整数；0 表示无限重试。',
        language: '界面语言',
        languageAuto: '跟随 SillyTavern',
        languageChinese: '中文',
        languageEnglish: 'English',
        costWarning: '注意：每次重新生成都会发起新的 API 请求，可能产生重复费用。',
        statusIdle: '当前没有自动重新生成',
        statusCountdown: ({ attempt }) => `第 ${attempt} 次自动重新生成 · 等待中`,
        statusCountdownElapsed: ({ elapsed, total }) => `已等待 ${elapsed} / ${total} 秒`,
        statusGenerating: ({ attempt }) => `第 ${attempt} 次自动重新生成 · 请求中`,
        statusGeneratingElapsed: ({ elapsed }) => `本次请求已等待 ${elapsed} 秒`,
        toastTitle: '自动重新生成',
        retryNotice: ({ attempt, seconds, reason, timeoutSeconds }) => reason === 'no-output-timeout'
            ? `连续 ${timeoutSeconds} 秒未收到可见内容，${seconds} 秒后进行第 ${attempt} 次自动重新生成。`
            : `上游返回 524，${seconds} 秒后进行第 ${attempt} 次自动重新生成。`,
        exhaustedNotice: ({ maxRetries }) => `已达到 ${maxRetries} 次自动重新生成上限，已停止重试。`,
    }),
    en: Object.freeze({
        title: 'Auto Regenerate on 524 / No Output',
        enabled: 'Enable extension',
        forceStreaming: 'Force Chat Completions streaming',
        forceStreamingHelp: 'SSE heartbeats work only for streaming requests. When enabled, the extension restores streaming at page load and before every Normal/Regenerate request so Cloudflare can stay connected while waiting for the upstream first byte.',
        noOutputTimeout: 'Regenerate after no output (seconds)',
        noOutputTimeoutHelp: 'Automatically Regenerate when no visible answer or reasoning arrives within 0–3600 seconds after the request is sent. Default: 60. Use 0 to disable. Changes apply to the next request.',
        retryDelay: 'Regenerate delay (seconds)',
        retryDelayHelp: 'Enter an integer from 1 to 3600.',
        maxRetries: 'Maximum automatic regenerations',
        maxRetriesHelp: 'Enter an integer from 0 to 100; 0 means unlimited.',
        language: 'Interface language',
        languageAuto: 'Follow SillyTavern',
        languageChinese: '中文',
        languageEnglish: 'English',
        costWarning: 'Note: every Regenerate starts a new API request and may incur additional charges.',
        statusIdle: 'No automatic Regenerate is currently running',
        statusCountdown: ({ attempt }) => `Automatic Regenerate attempt ${attempt} · Waiting`,
        statusCountdownElapsed: ({ elapsed, total }) => `Waited ${elapsed} / ${total} seconds`,
        statusGenerating: ({ attempt }) => `Automatic Regenerate attempt ${attempt} · Requesting`,
        statusGeneratingElapsed: ({ elapsed }) => `This request has waited ${elapsed} seconds`,
        toastTitle: 'Auto Regenerate',
        retryNotice: ({ attempt, seconds, reason, timeoutSeconds }) => reason === 'no-output-timeout'
            ? `No visible content arrived for ${timeoutSeconds} seconds. Automatic Regenerate attempt ${attempt} starts in ${seconds} seconds.`
            : `Upstream returned 524. Automatic Regenerate attempt ${attempt} starts in ${seconds} seconds.`,
        exhaustedNotice: ({ maxRetries }) => `The limit of ${maxRetries} automatic Regenerate attempts was reached. Retrying has stopped.`,
    }),
});

export function resolveLanguage(mode = 'auto', documentLanguage = '') {
    if (mode === 'zh' || mode === 'en') return mode;
    return String(documentLanguage).toLowerCase().startsWith('zh') ? 'zh' : 'en';
}

export function getStrings(mode = 'auto', documentLanguage = '') {
    return STRINGS[resolveLanguage(mode, documentLanguage)];
}
