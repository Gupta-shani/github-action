/**
 * The pages a link from outside the portal (a CSV export) may open after sign-in: a survey photo or a plot's page, and
 * nothing else. Each tab signs in on its own, so such a link always meets the sign-in page first; this list keeps the
 * address it goes on to inside these pages, whatever the link says.
 */
const RETURN_PATH = /^\/survey\/(photos\/\d{1,12}|plots\/\d{1,12}\/\d{1,16})$/;

/** The page to open after sign-in, or null when the address is not one of those pages. */
export function returnPath(url: string | null | undefined): string | null {
  return typeof url === 'string' && RETURN_PATH.test(url) ? url : null;
}
