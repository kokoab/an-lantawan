export interface ShareTarget {
  id: 'messenger' | 'facebook';
  /** The visible name, shown on hover and focus and read by screen readers. */
  label: string;
  href: string;
  /** Facebook opens a window; the Messenger link hands off to the app. */
  newTab: boolean;
  /**
   * The link only works where the Messenger app can take it (a phone or tablet). On a
   * desktop browser it does nothing, and Messenger's web share needs a Facebook app ID the
   * site does not have, so the control is left out there.
   */
  needsApp: boolean;
}

/**
 * Where a story can be shared. The story's address is encoded once here, so a title or
 * query string with `&`, `?` or `#` in it can't cut the link short.
 */
export function shareTargets(storyUrl: string): ShareTarget[] {
  const link = encodeURIComponent(storyUrl);
  return [
    {
      id: 'messenger',
      label: 'Messenger',
      href: `fb-messenger://share/?link=${link}`,
      newTab: false,
      needsApp: true,
    },
    {
      id: 'facebook',
      label: 'Facebook',
      href: `https://www.facebook.com/sharer/sharer.php?u=${link}`,
      newTab: true,
      needsApp: false,
    },
  ];
}
