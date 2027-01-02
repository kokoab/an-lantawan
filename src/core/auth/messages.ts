// Fixed messages only: nothing from the URL is shown on the page.
const ERRORS: Record<string, string> = {
  profile: 'Choose a Google account with a name and a verified email address.',
  cancelled: 'Sign-in was cancelled. Try again when you are ready.',
  expired: 'That sign-in took too long or was started in another tab. Try again.',
  google: "Google didn't confirm the sign-in. Try again.",
  busy: 'Too many sign-in attempts. Wait a minute, then try again.',
  not_configured:
    "Google sign-in isn't set up yet. Ask the site's developer to add the Google client ID and secret.",
};
export function authError(url: URL) {
  const code = url.searchParams.get('error') ?? '';
  return Object.hasOwn(ERRORS, code) ? ERRORS[code] : null;
}
