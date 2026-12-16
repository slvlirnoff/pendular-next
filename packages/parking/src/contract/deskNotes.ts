/**
 * Desk note (Cyprien 10 Dec 2026): an internal working note the desk keeps on a person, a request
 * or a grant ("prefers e-mail", "manager confirmed the early shift"). One note per subject, edited
 * in place; each save keeps the previous text as a version. The rules both the parking API
 * (apps/parking-api/src/routes/notes.ts) and the fixture API follow.
 *
 * Never shown to the employee: the notes live in their own collection that no /api/me route reads,
 * so neither the employee app nor the desk's read-only "Open their app" can reach them.
 */
import type { DeskNote, DeskNoteKind, EmployeeId, IsoDateTime } from '../types.js';

export const DESK_NOTE_KINDS: DeskNoteKind[] = ['person', 'request', 'grant'];
export const MAX_NOTE = 4000;
/** Versions kept per note (the oldest go first). */
export const MAX_NOTE_VERSIONS = 20;

export interface DeskNoteBody {
  text: string;
}

/** What GET answers: the note, or null when none was ever written. */
export interface DeskNoteView {
  note: DeskNote | null;
}

export const noteId = (kind: DeskNoteKind, subjectId: string): string => `${kind}:${subjectId}`;

export const isNoteKind = (k: string): k is DeskNoteKind => (DESK_NOTE_KINDS as string[]).includes(k);

/** Why a note body cannot be saved, or null. An empty text clears the note (its text stays as a version). */
export function noteProblem(body: unknown): string | null {
  const b = body as Partial<DeskNoteBody> | undefined;
  if (!b || typeof b !== 'object' || typeof b.text !== 'string') return 'A note needs text (an empty text clears it)';
  if (b.text.trim().length > MAX_NOTE) return `At most ${MAX_NOTE} characters`;
  return null;
}

/** The note after a save: the previous text becomes the newest version (unchanged text saves nothing new). */
export function writeNote(prev: DeskNote | undefined, kind: DeskNoteKind, subjectId: string, employeeId: EmployeeId, text: string, by: string, now: IsoDateTime): DeskNote {
  const t = text.trim();
  if (prev && prev.text === t) return prev;
  const versions = prev && prev.text ? [{ text: prev.text, at: prev.at, by: prev.by }, ...prev.versions] : (prev?.versions ?? []);
  return { id: noteId(kind, subjectId), kind, subjectId, employeeId, text: t, at: now, by, versions: versions.slice(0, MAX_NOTE_VERSIONS) };
}

/** A person's notes with text (their own, their requests', their grants'), newest first. */
export function notesOf(all: DeskNote[], employeeId: EmployeeId): DeskNote[] {
  return all.filter((n) => n.employeeId === employeeId && n.text).sort((a, b) => b.at.localeCompare(a.at));
}
