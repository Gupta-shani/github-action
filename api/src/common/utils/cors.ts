/**
 * The request headers a browser may send to the API from the allowed origin: the body type, the phone app's bearer
 * token, the web app's CSRF token, the screen and the tab the request comes from. A header not listed here fails the
 * browser's preflight, so a page cannot slip in anything else.
 */
export const CORS_ALLOWED_HEADERS = [
  'Content-Type',
  'Accept',
  'Authorization',
  'X-CSRF-Token',
  'X-Screen',
  'X-Tab-Id',
];
