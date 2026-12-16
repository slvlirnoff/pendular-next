/**
 * Desk note (Cyprien 10 Dec 2026): the desk's internal note on a person, a request or a grant.
 * Rules in `@pareto/parking/contract` (deskNotes.ts), shared with the fixture API. The notes are
 * their own collection, read by no /api/me route: the employee never sees them.
 */
import { isNoteKind, noteId, noteProblem, notesOf, writeNote } from '@pareto/parking/contract';
import type { DeskNoteKind, EmployeeId } from '@pareto/parking/types';
import { badRequest, HttpError, type Service } from '../service.js';
import type { Handlers } from './router.js';

/** The person a note's subject belongs to; 404 when the subject does not exist. */
function ownerOf(svc: Service, kind: string, id: string): EmployeeId {
  if (!isNoteKind(kind)) badRequest('kind is person, request or grant');
  if (kind === 'person') return svc.employee(id).id;
  const doc = kind === 'request' ? svc.db.get('requests', id) : svc.db.get('grants', id);
  if (!doc) throw new HttpError(404, 'notFound', `${kind} ${id} not found`);
  return doc.employeeId;
}

export const noteRoutes: Handlers = {
  'GET /api/desk/notes/:kind/:id': ({ svc, who, params }) => {
    svc.deskRead(who);
    ownerOf(svc, params.kind, params.id);
    return { note: svc.db.get('deskNotes', noteId(params.kind as DeskNoteKind, params.id)) ?? null };
  },

  'PUT /api/desk/notes/:kind/:id': ({ svc, who, params, body }) => {
    const by = svc.deskWrite(who);
    const employeeId = ownerOf(svc, params.kind, params.id);
    const problem = noteProblem(body);
    if (problem) badRequest(problem);
    const kind = params.kind as DeskNoteKind;
    const prev = svc.db.get('deskNotes', noteId(kind, params.id));
    const note = writeNote(prev, kind, params.id, employeeId, body.text, by, svc.now);
    return note === prev ? note : svc.db.put('deskNotes', note);
  },

  'GET /api/desk/people/:id/notes': ({ svc, who, params }) => {
    svc.deskRead(who);
    return notesOf(svc.db.all('deskNotes'), svc.employee(params.id).id);
  },
};
