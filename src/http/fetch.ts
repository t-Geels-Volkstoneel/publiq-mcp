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
 * `init.signal`, when given, is the MCP client's cancellation signal for the tool call: the
 * request is aborted when the client cancels, as well as after the timeout. See
 * https://ts.sdk.modelcontextprotocol.io/v2/servers/logging-progress-cancellation.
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
    const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
    const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
    const response = await fetch(url, { ...init, signal });
    return { response, text: await response.text() };
  } catch (error) {
    // The client cancelled the tool call. Nobody reads the answer any more, but say what happened.
    if (init.signal?.aborted) {
      throw new Error(cancelledMessage(init.method), { cause: error });
    }
    // AbortSignal.timeout() rejects with a DOMException named "TimeoutError".
    if (error instanceof Error && error.name === "TimeoutError") {
      throw new Error(timeoutMessage(url, init.method), { cause: error });
    }
    throw new Error(`Could not reach ${url.origin}. Check the network and the service URL.`, {
      cause: error,
    });
  }
}

/** Added to timeout and cancel errors of writes: retrying blindly could, e.g., create an event twice. */
const MAY_BE_APPLIED =
  "The change may still have been applied: check the current state (get_event or search_events) before retrying.";

function cancelledMessage(method = "GET"): string {
  const message = "The request was cancelled.";
  return method === "GET" ? message : `${message} ${MAY_BE_APPLIED}`;
}

function timeoutMessage(url: URL, method = "GET"): string {
  const message = `${url.origin} did not answer within ${REQUEST_TIMEOUT_MS / 1000} seconds.`;
  if (method === "GET") return message;
  // The server may have processed the request before it went silent.
  return `${message} ${MAY_BE_APPLIED}`;
}
