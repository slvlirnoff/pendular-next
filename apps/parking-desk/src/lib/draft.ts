/**
 * A form over saved data (sim run 5, T-005): the desk's edits, or null while it has edited
 * nothing. Untouched, the form shows the saved data as it is now, so a reload after another
 * action (e.g. a reminder that adds a dated line) never reads as "unsaved changes".
 */
export function shownDraft<T>(edit: T | null, saved: T): { draft: T; dirty: boolean } {
  if (edit === null) return { draft: saved, dirty: false };
  return { draft: edit, dirty: JSON.stringify(edit) !== JSON.stringify(saved) };
}
