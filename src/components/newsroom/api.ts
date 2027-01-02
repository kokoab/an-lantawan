import type { MutationResult, WorkspaceData } from '../../core/newsroom';

// Cookies are shared across tabs. A stale workspace must never save as a different editor.
let activeEditor: number | undefined;

export async function request<T extends { ok: true }>(
  init?: RequestInit,
  path = '/api/admin/newsroom',
): Promise<T> {
  const headers = new Headers(init?.headers);
  if (activeEditor && init?.method === 'POST')
    headers.set('X-Newsroom-Editor', String(activeEditor));
  const response = await fetch(path, { cache: 'no-store', ...init, headers });
  if (response.status === 401) throw new Error('Sign in again, then retry.');
  const body = (await response.json().catch(() => null)) as
    | (T & { message?: string })
    | { ok: false; message?: string }
    | null;
  if (response.status === 403 && body && 'error' in body && body.error === 'origin')
    throw new Error(
      'This page’s address changed. Open the newsroom from its original address and retry.',
    );
  if (response.status === 403 && !body?.message)
    throw new Error(
      'Your account doesn’t have permission for this action. Check which account is signed in.',
    );
  if (!response.ok || !body?.ok) {
    throw new Error(
      typeof body?.message === 'string'
        ? body.message
        : 'The newsroom couldn’t complete that request. Try again.',
    );
  }
  return body;
}

export async function loadWorkspace(signal: AbortSignal) {
  const response = await request<{ ok: true; data: WorkspaceData }>({ signal });
  activeEditor = response.data.me.id;
  return response.data;
}

export function saveWorkspace(action: string, fields: Record<string, unknown>) {
  if (action === 'createEventFolder') {
    const body = new FormData();
    body.set('action', 'event-folder');
    body.set('id', String(fields.id));
    body.set('projectId', String(fields.projectId));
    return request<MutationResult>({ method: 'POST', body }, '/api/admin/newsroom/drive');
  }
  return request<MutationResult>({
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...fields, action }),
  });
}
