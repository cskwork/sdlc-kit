# sdlc-kit v3.24.7

## Decision tab UX polish
- **Raw log guard**: Machine-formatted queue notes (`[2026-... tt=...]`, `todo:...`) are never shown in the "What you need to do" callout; they fall back to the brief's `Your call` and move to `Dev details`.
- **Action-first env cards (`cardVariant: 'env'`, `compactContext`)**: Environment/VPN action cards focus the top of the card on the stage progress strip, headline, required action, 1-click Terminal command, and a specific confirmation button (`actionButtonLabel`, while preserving the underlying reply payload in `data-opt`). Background facts, evidence gallery, and judge history fold cleanly below the action bar.
- **5-stage progress strip (`.dec-progress`)**: Displays `Intent → Plan → Build → Evidence → Deliver` progress at the top of Decision cards whenever `item.sdlc.phase` or brief `Phase` is present.
- **Deduplicated `Why now`**: Hides the `Why now` fact when it repeats the card headline verbatim.
