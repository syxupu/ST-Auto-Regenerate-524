# ST-Auto-Regenerate-524

[简体中文](README_CN.md)

A zero-configuration SillyTavern UI extension that automatically runs a native Regenerate after an explicit upstream HTTP 524 response.

## Features

- Detects both a direct HTTP `524` response and a structured SSE error with `error.status = 524`.
- Waits exactly 3 seconds, then calls SillyTavern's native `Generate('regenerate')` flow.
- Rebuilds the character card, chat history, World Info, and extension prompts for every retry.
- Removes the empty or partial assistant reply owned by the failed attempt.
- Keeps one user message and retries indefinitely until the request succeeds.
- Cancels immediately when Stop is clicked, the chat/character changes, or the page closes.
- Does not act on group chats, Swipe, Continue, quiet/dry-run, or automatic/background generations.
- Does not match the text `524`; only explicit HTTP or structured SSE status values are retryable.

## Requirements

- SillyTavern 1.14.0 or newer.
- Chat Completions streaming enabled (`stream_openai=true`).
- The 524 response must reach the browser.

This extension does not send heartbeats, modify Caddy/Cloudflare, extend proxy timeouts, or install a server plugin.

## One-click installation

1. Open **Extensions** in SillyTavern.
2. Select **Install extension**.
3. Paste:

   ```text
   https://github.com/syxupu/ST-Auto-Regenerate-524
   ```

4. Click **Install for me**, then ensure **Auto Regenerate on 524** is enabled.

The extension has no settings panel. Disabling it in **Manage extensions** disables all behavior.

## Behavior and cost warning

Every retry is a new API request and may be billed again. The retry count is unlimited while the page remains open and the current single-character chat does not change.

Only status 524 retries automatically. HTTP 429/500, network failures, HTTP 200 with empty content, and user cancellation follow SillyTavern's normal error handling.

## Development

No build step or runtime dependency is required.

```bash
npm run check
npm test
```

The extension uses native ES modules and Node's built-in test runner. Its fetch wrapper is chain-friendly: it wraps the fetch function present at load time and restores it only if it is still the active wrapper.

## License

[GNU Affero General Public License v3.0](LICENSE)
