import { HttpErrorResponse } from '@angular/common/http';

/**
 * The message to show for a failed API call. Only 401 needs the caller's wording: what it means depends on the form.
 * The API words every other refusal (invalid input, access denied, not found, conflict, rate limit, OTP trouble) for the user.
 */
export function errorMessage(error: unknown, unauthorized: string): string {
  const status = error instanceof HttpErrorResponse ? error.status : 0;
  if (status === 401) {
    return unauthorized;
  }
  if ([400, 403, 404, 409, 429, 503].includes(status)) {
    const message = (error as HttpErrorResponse).error?.message;
    return Array.isArray(message)
      ? message.join('. ')
      : String(message ?? 'The request was refused.');
  }
  if (unreachable(error)) {
    return 'The server cannot be reached right now. Try again in a moment.';
  }
  return 'Something went wrong. Try again.';
}

/**
 * No answer from the API itself: the network is down (0), or the proxy in front answered because the API is stopped or
 * restarting (502/504, or a 5xx without the JSON body every API error has).
 */
const unreachable = (error: unknown): boolean =>
  error instanceof HttpErrorResponse &&
  (error.status === 0 ||
    error.status === 502 ||
    error.status === 504 ||
    (error.status >= 500 && typeof error.error?.message !== 'string'));

/**
 * errorMessage for a request that asked for a file (responseType 'blob'): the API's refusal then arrives as a Blob, so its
 * JSON is read first and the API's own words are shown instead of a generic refusal.
 */
export async function apiErrorMessage(error: unknown, unauthorized: string): Promise<string> {
  if (error instanceof HttpErrorResponse && error.error instanceof Blob) {
    let body: unknown = null;
    try {
      body = JSON.parse(await error.error.text());
    } catch {
      // Not JSON: the generic wording below.
    }
    error = new HttpErrorResponse({
      error: body,
      status: error.status,
      statusText: error.statusText,
      url: error.url ?? undefined,
    });
  }
  return errorMessage(error, unauthorized);
}
