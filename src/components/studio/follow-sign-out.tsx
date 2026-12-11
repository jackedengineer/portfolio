"use client";

import { useEffect } from "react";

import { onSignedOutElsewhere } from "./session-signal";

/**
 * Loads the page again when the owner signs out in another tab, which the guard
 * in front of the studio answers with the sign-in page. A tab holding text that
 * is not saved asks before it goes, as it does for any other way of leaving.
 */
export function FollowSignOut() {
  useEffect(() => onSignedOutElsewhere(() => window.location.reload()), []);
  return null;
}
