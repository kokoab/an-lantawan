import { MAX_BULK, planTriage, type TriageAction, triageSummary } from '../core/sumat/triage';
import type { Db } from '../db/client';
import { messagesForTriage, saveTriage, TriageConflict } from '../db/queries/admin/sumat';
import type { SignedInEditor } from '../db/queries/auth';
import type { AREAS } from './admin';

export type TriageResult = { ok: true } | { ok: false; problem: string };

const AREA: (typeof AREAS)[number] = 'Sumat';

/**
 * Shortlists, archives, moves back or marks as duplicate the letters an editor picked, and
 * logs it with the way back. Says why when it can't.
 */
export async function triageMessages(
  db: Db,
  editor: Pick<SignedInEditor, 'id' | 'person'>,
  ids: number[],
  action: TriageAction,
): Promise<TriageResult> {
  if (ids.length === 0) return { ok: false, problem: 'Pick a letter first.' };
  if (ids.length > MAX_BULK)
    return { ok: false, problem: `Pick up to ${MAX_BULK} letters at a time.` };

  const plan = planTriage(await messagesForTriage(db, ids), action);
  if (plan.changes.length === 0 && plan.skipped > 0)
    return { ok: false, problem: 'Published letters can only be archived.' };

  try {
    await saveTriage(db, plan, {
      editorId: editor.id,
      personId: editor.person?.id ?? null,
      area: AREA,
      action: 'update',
      entityType: 'sumat',
      summary: triageSummary(action, plan.changes.length),
    });
  } catch (e) {
    if (e instanceof TriageConflict)
      return {
        ok: false,
        problem: 'Someone changed those letters a moment ago. Nothing was moved. Try again.',
      };
    throw e;
  }
  return { ok: true };
}
