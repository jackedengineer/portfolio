/*
  One tab tells the owner's other tabs that the session is over, so a draft does
  not stay on screen in a tab nobody is looking at. The message is only a hint
  to load the page again: the server decides what a tab may show.
  https://developer.mozilla.org/en-US/docs/Web/API/BroadcastChannel
*/
const CHANNEL = "studio:session";

function openChannel(): BroadcastChannel | null {
  return "BroadcastChannel" in window ? new BroadcastChannel(CHANNEL) : null;
}

export function tellOtherTabsSignedOut() {
  const channel = openChannel();
  channel?.postMessage("signed-out");
  channel?.close();
}

/** Calls `then` when another tab signs out. Returns the way to stop listening. */
export function onSignedOutElsewhere(then: () => void): () => void {
  const channel = openChannel();
  if (!channel) return () => undefined;
  channel.onmessage = then;
  return () => channel.close();
}
