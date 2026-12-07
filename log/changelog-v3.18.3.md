# v3.18.3

Cleaner Decision Inbox cards for in-app ticket replies.

## Changes

- **Direct in-app reply hints**: `decision-view.mjs` peels in-app direct-reply instructions into calm helper hints beside the recommended primary button (`--pick 1`), instead of directing users out to an external tracker.
- **Quieter "What to do now" callout**: trailing timestamped automation trace logs (`· [YYYY-MM-DDT...] ...`) are tucked out of the main action summary while remaining available verbatim under Developer details (`rawWaiting`).
