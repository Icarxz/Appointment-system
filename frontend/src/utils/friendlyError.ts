type ErrorDetails = {
  message?: unknown;
  status?: unknown;
  response?: { status?: unknown };
};

// The browser cannot tell a lost connection from a server that is starting up or a block on the hosting side (a Cloudflare
// check in front of Render answers without CORS headers and looks the same), so the text does not blame the person's internet.
const NETWORK_ERROR = "Can't reach the server right now. Try again in a few minutes, or from another network.";
const SERVER_ERROR = 'Something went wrong on our side. Please try again. If it keeps happening, tell your administrator.';

export function responseError(response: Pick<Response, 'status'>, message: unknown): Error & { status: number } {
  return Object.assign(new Error(typeof message === 'string' ? message : ''), { status: response.status });
}

/**
 * The text to show for an error. Most statuses get a general text, because the server's own may say only "Forbidden".
 * `showServerText`: statuses for which this caller knows the server sends a sentence written for the user
 * (401 and 403 when logging in, 429 when sending a request), so that sentence is shown instead.
 */
export function friendlyError(error: unknown, fallback: string, showServerText: readonly number[] = []): string {
  const details = error && typeof error === 'object' ? error as ErrorDetails : undefined;
  const status = typeof details?.status === 'number'
    ? details.status
    : typeof details?.response?.status === 'number' ? details.response.status : undefined;

  const message = typeof error === 'string'
    ? error
    : typeof details?.message === 'string' ? details.message : '';
  const useServerText = status !== undefined && showServerText.includes(status) && message.trim() !== '';

  if (!useServerText) {
    if (status === 401) return 'Your session expired. Please log in again.';
    if (status === 403) return "You don't have permission to do that.";
    if (status === 404) return 'That item could not be found. It may have been removed.';
    if (status === 429) return 'Too many attempts. Please wait a minute and try again.';
    if (status !== undefined && status >= 500) return SERVER_ERROR;
  }

  if (/\b(?:failed to fetch|fetch failed|network error|load failed|ECONNREFUSED|ECONNRESET|ENOTFOUND|ETIMEDOUT)\b/i.test(message)
    || (error instanceof TypeError && !message.trim())) {
    return NETWORK_ERROR;
  }
  if (/\bstack\b|\bObjectId\b|\bE11000\b|\bmongoose\b|\bUnexpected token\b|\bundefined\b|[{}]|<!doctype|^\s*</i.test(message)
    || /\b(?:TypeError|SyntaxError|ReferenceError|RangeError)\b|\n\s*at\s+/i.test(message)) {
    return fallback;
  }
  return message || fallback;
}
