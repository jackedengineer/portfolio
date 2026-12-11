/**
 * Every cached public read carries this tag, and publishing, unpublishing and
 * moving a note refresh it. It has a file to itself so that the studio's
 * actions can name it without loading the public reads.
 */
export const NOTES_TAG = "notes";
