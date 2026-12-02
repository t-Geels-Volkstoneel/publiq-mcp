/** How long to wait for a publiq API before giving up, so a hanging service cannot block a tool. */
const REQUEST_TIMEOUT_MS = 30_000;

/** A finished HTTP exchange: the response and its whole body as text. */
interface FetchedResponse {
  response: Response;
  text: string;
}

/**
 * Sends a request and reads the whole body, with a timeout and readable errors.
 *
 * Plain `fetch` waits forever on a hanging server and rejects with a bare "fetch failed".
 * This wrapper names the host, so the model (and the user) can tell what went wrong. The body
 * is read here because the timeout also covers it: a server can send headers and then stall.
 *
 * @throws {Error} When the request times out or the connection fails. HTTP error statuses are
 *   not errors here: the caller inspects `response.ok`.
 */
export async function fetchWithTimeout(url: URL, init: RequestInit): Promise<FetchedResponse> {
  try {
    const response = await fetch(url, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    return { response, text: await response.text() };
  } catch (error) {
    // AbortSignal.timeout() rejects with a DOMException named "TimeoutError".
    if (error instanceof Error && error.name === "TimeoutError") {
      throw new Error(timeoutMessage(url, init.method), { cause: error });
    }
    throw new Error(`Could not reach ${url.origin}. Check the network and the service URL.`, {
      cause: error,
    });
  }
}

function timeoutMessage(url: URL, method = "GET"): string {
  const message = `${url.origin} did not answer within ${REQUEST_TIMEOUT_MS / 1000} seconds.`;
  if (method === "GET") return message;
  // The server may have processed the request before it went silent. Retrying blindly could,
  // for example, create the same event twice.
  return `${message} The change may still have been applied: check the current state (get_event or search_events) before retrying.`;
}
