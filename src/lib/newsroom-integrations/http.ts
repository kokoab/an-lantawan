import type { APIRoute } from 'astro';
import { z } from 'zod';
import { NewsroomError } from '../../core/newsroom-rules';
import type { SignedInEditor } from '../../db/queries/auth';
import { editorOf } from '../admin';

export const id = z.number().int().positive();
export const queryId = z
  .string()
  .regex(/^[1-9]\d*$/)
  .transform(Number)
  .pipe(id);
export const secret = z.string().trim().min(1).max(5000);

export function endpoint(
  handler: (context: Parameters<APIRoute>[0], editor: SignedInEditor) => Promise<Response>,
): APIRoute {
  return async (context) => {
    try {
      return await handler(context, editorOf(context));
    } catch (error) {
      const known = error instanceof NewsroomError;
      return Response.json(
        {
          ok: false,
          message: known
            ? error.message
            : 'The operation failed. Refresh the ticket and try again.',
        },
        { status: known ? error.status : 500 },
      );
    }
  };
}

export function checkLength(request: Request, max: number) {
  const size = Number(request.headers.get('Content-Length'));
  if (!Number.isSafeInteger(size) || size <= 0 || size > max)
    throw new NewsroomError('Check the file or request size and try again.', 413);
}

export async function external(
  url: URL | string,
  message: string,
  init: RequestInit = {},
  missing?: () => NewsroomError,
) {
  const response = await fetch(url, {
    ...init,
    redirect: 'error',
    signal: AbortSignal.timeout(30_000),
  }).catch(() => null);
  if (!response?.ok) {
    await response?.body?.cancel().catch(() => undefined);
    if (response?.status === 404 && missing) throw missing();
    throw new NewsroomError(message, 502);
  }
  return response;
}

export async function readService<T>(response: Response, schema: z.ZodType<T>, message: string) {
  const parsed = schema.safeParse(await response.json().catch(() => null));
  if (!parsed.success) throw new NewsroomError(message, 502);
  return parsed.data;
}
