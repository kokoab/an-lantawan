import type { Db } from '../client';
import { currentPrompt } from './sumat';

/**
 * Data a layout and its page both need, read once per request. The first caller starts the
 * query and later callers share its answer, so it makes no difference whether the page or
 * the layout asks first. Keyed by the request, so nothing is shared between visitors.
 */
const perRequest = new WeakMap<Request, Map<string, Promise<unknown>>>();

export function once<T>(request: Request, key: string, load: () => Promise<T>): Promise<T> {
  let shared = perRequest.get(request);
  if (!shared) {
    shared = new Map();
    perRequest.set(request, shared);
  }
  let answer = shared.get(key) as Promise<T> | undefined;
  if (!answer) {
    answer = load();
    shared.set(key, answer);
  }
  return answer;
}

/** The open Sumat prompt, or null when Sumat is closed. Read by the layout and by pages. */
export const requestPrompt = (db: Db, request: Request) =>
  once(request, 'sumat-prompt', () => currentPrompt(db));
