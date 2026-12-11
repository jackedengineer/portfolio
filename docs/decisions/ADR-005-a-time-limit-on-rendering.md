# ADR-005: Rendering a note has a time limit and a depth limit

Status: accepted

Date: 2026-12-11

## Context

The studio's preview, its history and the public pages all turn Markdown into a page with one function, `renderMarkdown`. Review measured what hostile or unlucky text costs it. A note of ordinary writing at the 200,000 character limit renders in under half a second. The same length of `![` repeated took five seconds, a long run of stars took six seconds and then overflowed the stack, and one code block of crafted text held the highlighter for 63 seconds.

Rendering is synchronous. While it runs the server process answers nothing else, and the framework runs one server action at a time for a browser, so a slow preview also holds up the save queued behind it.

Only the signed-in owner can send text to the renderer, so this is not an open door. It is still a way for one pasted file to stall the studio, and after module 4 a way to publish a page that cannot be built.

## Decision

`renderMarkdown` stops after 4 seconds (`RENDER_BUDGET_MS`) and refuses a tree nested more than 100 levels deep (`MAX_DEPTH`). Either way it throws `RenderRefused`, and a stack overflow inside the parser is reported the same way.

The limit is enforced by running the synchronous part of the render through `node:vm` with its `timeout` option, which interrupts running JavaScript. Nothing is sandboxed by this and nothing from the note is evaluated: the call is `work()`, where `work` is the site's own function.

The highlighter uses Shiki's JavaScript regular expression engine instead of the WebAssembly build of Oniguruma. A time limit cannot interrupt WebAssembly safely, and the 63 second case was inside it. On samples of all fifteen languages the site highlights, the two engines produced identical output. The highlighter is built again after a timeout, because it was stopped part-way through.

In the studio a refusal is an answer, not an error. `renderForStudio` returns `too-heavy`, the preview and the history say that the text takes too long or is nested too deep, and the note opens, saves and restores as usual. The preview asks for one render at a time and skips to the newest text when the answer comes back.

## Alternatives considered

- **Guess the cost from the text before rendering.** Counting brackets and stars is easy to get around and refuses honest text. A hard limit needs no guess.
- **Render in a worker thread and terminate it.** It would also keep the server answering during a render. It needs the renderer's output to cross a thread boundary as data, where today it is a React element. Worth doing if previews ever feel slow; not needed to make them safe.
- **A shorter limit.** Ordinary text at the size limit takes about 400 ms here. Four seconds leaves room for a slow serverless start. Publishing can use a stricter one.

## Consequences

- A note the renderer gives up on can be written and saved but not previewed. Module 4 must render within the limit before it publishes, so such a note can never become a public page that fails to build.
- Public pages are highlighted by the JavaScript engine too. If a grammar ever differs between the engines, it would show there.
- The time limit relies on `node:vm` behaving on the host as it does locally. That is not verified on Vercel until the first deploy.
- A save can still wait behind one preview, for at most the limit.
