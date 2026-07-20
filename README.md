# ST-Auto-Regenerate-524

[简体中文](README_CN.md)

A configurable SillyTavern UI extension that automatically runs a native Regenerate after a request produces no visible content for too long or returns an explicit upstream HTTP 524 response.

## When this is useful

Sometimes you press Send in SillyTavern, the model produces no text at all, and you wait a long time only to receive a 524 error. You may otherwise have to click Regenerate repeatedly yourself. This extension watches those stuck requests for you: if no visible answer or reasoning appears within your chosen time, it stops that request, waits briefly, and automatically runs Regenerate. An explicit upstream 524 starts the same retry flow.

In plain terms, keep using SillyTavern normally. If the model starts replying in time, the extension does nothing. It steps in only when a request stays completely silent for too long or explicitly returns 524.

## Features

- Detects both a direct HTTP `524` response and a structured SSE error with `error.status = 524`.
- Forces Chat Completions streaming by default and rechecks it at page load and before every Normal/Regenerate request, preventing `stream_openai=false` from disabling server-side SSE heartbeats.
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

- SillyTavern 1.13.4 through 1.18.0.
- To wait through Cloudflare, the SillyTavern server or reverse proxy must be able to emit SSE heartbeats while it waits for the upstream first byte. This frontend extension keeps requests streaming, but cannot add heartbeats to a server that does not implement them.
- The 524 response or streaming request must reach the browser.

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
- **Force Chat Completions streaming**: enabled by default. The extension keeps `stream_openai` set to `true`, allowing server-side SSE heartbeats to reach the browser. If disabled, a non-streaming request may time out at Cloudflare while waiting for the complete upstream response.
- **Time before a silent request is considered stuck (UI label: Regenerate after no output)**: the maximum time from the actual request being sent until the extension decides that the model has not started responding. The first visible answer character or reasoning content immediately disarms this timer; a later slowdown or pause will not trigger Regenerate. Enter 0–3600 seconds; default `60`. `0` disables proactive no-output detection while keeping explicit 524 handling. Changes apply to the next request and do not restart the current timer.
- **Pause after failure before retrying (UI label: Regenerate delay)**: the buffer between the extension confirming a no-output timeout or receiving a 524 and actually starting the next Regenerate request. Enter 1–3600 seconds; default `3`. This setting does not extend the no-output cutoff above.
- **Maximum automatic regenerations**: an integer from 0 to 100; `0` means unlimited.
- **Interface language**: follow SillyTavern automatically, or force 中文/English. Changes apply immediately and persist across reloads.

For example, with “Regenerate after no output” set to `60` seconds and “Regenerate delay” set to `3` seconds, 60 seconds of complete silence causes the extension to stop the request. It then waits 3 more seconds before starting automatic Regenerate attempt 1. The first setting answers “how long until this is considered stuck?”; the second answers “once it is stuck, how long until the next try?”.

After a 524 or no-output timeout is detected, the status box displays the current automatic Regenerate attempt. During the configured delay it shows `elapsed / total` seconds. When the Regenerate request is actually sent, the timer resets to zero and tracks how long that request has been waiting. The original user request and manual Regenerate actions are not counted. The status returns to idle after success, cancellation, stopping, or retry exhaustion.

The no-output timer waits only for the first visible content in that request. Visible answer text or reasoning permanently disarms the timer for that attempt; a later pause does not trigger it. Heartbeats, SSE metadata, and the `...` placeholder do not count as visible content.

Disabling the internal switch cancels a pending or active automatic retry, but does not stop an original user generation that has not entered the retry flow. Disabling the extension in **Manage extensions** unloads all behavior.

## Behavior and cost warning

Every retry is a new API request and may be billed again. The retry limit counts automatic Regenerate calls only, not the original user request. When a finite limit is exhausted, the failed empty/partial reply is removed and SillyTavern's controls are restored.

Status 524 and the configured no-output threshold retry automatically. HTTP 429/500, ordinary network failures, and user cancellation follow SillyTavern's normal error handling.

`AbortError: The operation was aborted` in the browser does not necessarily mean an upstream 524. In the diagnosed configuration, `stream_openai=false` bypassed the SSE path, leaving the server nowhere to send its heartbeat. Cloudflare or the browser then cancelled the connection while it waited for the first response byte. The streaming guard fixes that configuration failure without changing the API endpoint, Mihomo, or other proxy settings.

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
