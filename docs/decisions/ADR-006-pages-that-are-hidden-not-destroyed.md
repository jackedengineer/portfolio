# ADR-006: Studio pages are written for being hidden and shown again

Status: accepted

Date: 2026-12-11

## Context

With `cacheComponents` on, the framework does not destroy a page that is left. It hides it, keeps its state and its DOM, runs its effect cleanups, and runs the effects again when the same page is shown on the way back. Three bugs came from assuming that leaving destroys a page: an editor that came back with stale text and refused every save, draft text that stayed in the document after sign-out, and a notes list that was out of date after Back.

https://nextjs.org/docs/app/guides/preserving-ui-state

## Decision

- **One autosave controller per editor, made once.** It is not made in an effect and is not stopped when the page is hidden, so text typed just before leaving is still sent, and still retried, from a hidden page.
- **The "leave this page?" question belongs to the controller, not to an effect.** The controller adds the browser's `beforeunload` listener when there is unsaved text and removes it when a save gets through. An effect would have dropped the question the moment the page was hidden, with a save still on its way.
- **Text sent with no answer is in doubt, and is sent again before anything newer.** The server answers a repeat of stored text as saved (ADR-002), so the repeat is harmless when the first one did arrive.
- **Signing out is a full page load.** A move inside the running page would leave every visited studio page, draft text included, hidden in the document. The sign-out also tells the owner's other tabs over a `BroadcastChannel`, and they load again too. The message is only a hint to reload: the server decides what a tab may show.
- **A page that lists what other pages change reads its data again when it is shown again.**
- **Deleting asks in a `<dialog>`**, with "Keep the draft" first so that Enter and stray keys keep it.

## Alternatives considered

- **Turn the behaviour off for the studio.** There is no switch for one segment, and `cacheComponents` is what the public pages' caching is built on (ADR-003).
- **Stop the controller on hide and start a new one on show.** Simple, and it loses the text typed in the last second before a link is clicked.

## Consequences

- Browser tests must find elements by role. A hidden page's elements are still in the document, and `getByText` or `getByLabel` will find them.
- A server action posts to the address of the page on screen, so a hidden editor's save posts to the list's address. Every action checks the session itself for that reason, and none relies on the address.
- A tab with unsaved text asks before it reloads when another tab signs out.
