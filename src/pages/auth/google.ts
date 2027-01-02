import { env } from 'cloudflare:workers';
import { generateCodeVerifier, generateState } from 'arctic';
import type { APIRoute } from 'astro';
import { safeNextPath } from '../../core/auth/google';
import { consumeRegistrationLink, setOAuthCookies } from '../../lib/auth-cookies';
import { googleClient } from '../../lib/google';
import { underLimit } from '../../lib/rate-limit';

/** Sends the browser to Google's account picker. */
export const GET: APIRoute = async ({ request, url, cookies, redirect }) => {
  const nonce = url.searchParams.get('request');
  const registering = nonce !== null;
  const screen = registering ? '/admin/register' : '/admin/signin';
  if (registering && !consumeRegistrationLink(cookies, nonce)) {
    return redirect('/admin/register?error=expired', 303);
  }
  if (!(await underLimit(env.AUTH_LIMITER, request, 'auth'))) {
    return redirect(`${screen}?error=busy`, 303);
  }
  const client = googleClient(url.origin);
  if (!client) return redirect(`${screen}?error=not_configured`, 303);

  // The callback trusts the intent only after matching the complete state cookie.
  const state = registering ? `request.${generateState()}` : generateState();
  const verifier = generateCodeVerifier();
  const authUrl = client.google.createAuthorizationURL(state, verifier, [
    'openid',
    'email',
    'profile',
  ]);
  authUrl.searchParams.set('prompt', 'select_account');

  setOAuthCookies(cookies, { state, verifier, next: safeNextPath(url.searchParams.get('next')) });
  return redirect(authUrl.toString(), 303);
};
