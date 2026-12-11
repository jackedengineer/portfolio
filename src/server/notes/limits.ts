/*
  How long each field may be. Kept apart from the rules in input.ts, which
  need the validation library: the editor shows these numbers, and a browser
  should not have to fetch that library to learn them.
*/
export const TITLE_LIMIT = 200;
export const SUMMARY_LIMIT = 500;
export const LABEL_LIMIT = 60;
/** About thirty thousand words, several times the longest note there will be. */
export const BODY_LIMIT = 200_000;

/** How many kept copies the history lists, newest first. Ten minutes apart, that is more than 80 hours of writing on one note. */
export const HISTORY_LIMIT = 500;
