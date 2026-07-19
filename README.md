# ST-Auto-Regenerate-524

[简体中文](README_CN.md)

A configurable SillyTavern UI extension that automatically runs a native Regenerate after a request produces no visible content for too long or returns an explicit upstream HTTP 524 response.

## Features

- Detects both a direct HTTP `524` response and a structured SSE error with `error.status = 524`.
- Watches from the moment a streaming request is sent and stops it when no visible answer or reasoning arrives for `60` seconds by default.
- Waits for a configurable delay (3 seconds by default), then calls SillyTavern's native `Generate('regenerate')` flow.
- Rebuilds the character card, chat history, World Info, and extension prompts for every retry.
- Removes the empty or partial assistant reply owned by the failed attempt.
- Keeps one user message and retries up to the configured limit; `0` preserves unlimited retries.
- Provides an Extensions panel with an enable switch, no-output threshold, retry delay, retry limit, and Auto/中文/English language selection.
- Shows the active automatic Regenerate attempt, delay progress, and request wait time live in the Extensions panel.
- Cancels immediately when Stop is clicked, the chat/character changes, or the page closes.
- Does not act on group chats, Swipe, Continue, quiet/dry-run, or automatic/background generations.
- Does not match the text `524`; only explicit HTTP or structured SSE status values are retryable.

## Requirements

- SillyTavern 1.13.4 through 1.18.0 (newer releases are supported on a best-effort basis).
- Chat Completions streaming enabled (`stream_openai=true`).
- The 524 response or streaming request must reach the browser.

This extension does not send heartbeats, modify Caddy/Cloudflare, extend proxy timeouts, or install a server plugin.

## One-click installation

1. Open **Extensions** in SillyTavern.
2. Select **Install extension**.
3. Paste:

   ```text
   https://github.com/syxupu/ST-Auto-Regenerate-524
   ```

4. Click **Install for me**, then ensure **Auto Regenerate on 524** is enabled.

## Settings

Open **Extensions**, then expand **Auto Regenerate on 524** in the left column.

- **Enable extension**: turns automatic 524/no-output handling on or off without unloading the extension.
- **Regenerate after no output**: an integer from 0 to 3600 seconds; default `60`. `0` disables proactive timeouts while keeping 524 handling. Changes apply to the next request and do not restart the current timer.
- **Regenerate delay**: an integer from 1 to 3600 seconds; default `3`.
- **Maximum automatic regenerations**: an integer from 0 to 100; `0` means unlimited.
- **Interface language**: follow SillyTavern automatically, or force 中文/English. Changes apply immediately and persist across reloads.

After a 524 or no-output timeout is detected, the status box displays the current automatic Regenerate attempt. During the configured delay it shows `elapsed / total` seconds. When the Regenerate request is actually sent, the timer resets to zero and tracks how long that request has been waiting. The original user request and manual Regenerate actions are not counted. The status returns to idle after success, cancellation, stopping, or retry exhaustion.

The no-output timer waits only for the first visible content in that request. Visible answer text or reasoning permanently disarms the timer for that attempt; a later pause does not trigger it. Heartbeats, SSE metadata, and the `...` placeholder do not count as visible content.

Disabling the internal switch cancels a pending or active automatic retry, but does not stop an original user generation that has not entered the retry flow. Disabling the extension in **Manage extensions** unloads all behavior.

## Behavior and cost warning

Every retry is a new API request and may be billed again. The retry limit counts automatic Regenerate calls only, not the original user request. When a finite limit is exhausted, the failed empty/partial reply is removed and SillyTavern's controls are restored.

Status 524 and the configured no-output threshold retry automatically. HTTP 429/500, ordinary network failures, and user cancellation follow SillyTavern's normal error handling.

The `60`-second default is a warning threshold for the current target workflow, not a universal failure boundary for every model or provider. A small number of slow requests may still succeed after 60 seconds. Increase it to `90` or `105` seconds if you prefer a more conservative cutoff.

## Development

No build step or runtime dependency is required.

```bash
npm run check
npm test
```

The extension uses native ES modules and Node's built-in test runner. Runtime status exists only for the current page and is not persisted. Its fetch wrapper is chain-friendly: it wraps the fetch function present at load time and restores it only if it is still the active wrapper.

## License

[GNU Affero General Public License v3.0](LICENSE)
