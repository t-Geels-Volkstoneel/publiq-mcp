import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { ServiceUrls } from "../config.js";
import { EventStore } from "./event-store.js";
import { EVENT_GALLERY, ImageStore, MAX_IMAGE_BYTES } from "./image-store.js";
import { OrganizerStore } from "./organizer-store.js";
import { invalidSyntax, MockProblem, notFound, unauthorized } from "./problems.js";
import { searchEvents, searchOrganizers, searchPlaces } from "./search.js";

/** Credentials the mock accepts. They only work against the mock. */
export const MOCK_CLIENT_ID = "mock-client-id";
export const MOCK_CLIENT_SECRET = "mock-client-secret";

const DEFAULT_TOKEN_TTL_SECONDS = 3600;

interface MockServerOptions {
  /** Port to listen on; 0 (default) picks a free one. */
  port?: number;
  /** Lifetime of issued tokens, shortened in tests to exercise token refresh. */
  tokenTtlSeconds?: number;
  /** Clock, injectable for tests. */
  now?: () => Date;
}

/** A running mock, serving all publiq APIs from a single origin. */
export interface MockServer {
  /** Service URLs to configure the MCP server with; all point to this mock. */
  urls: ServiceUrls;
  store: EventStore;
  organizers: OrganizerStore;
  close(): Promise<void>;
}

/** Request context handed to each route. */
interface Context {
  params: string[];
  query: URLSearchParams;
  /** The JSON body, parsed; `undefined` for multipart requests. */
  body: unknown;
  /** The raw body and its content type, for multipart requests. */
  rawBody: Buffer;
  contentType: string;
  /** The client the bearer token was issued to. */
  client: string;
}

type Handler = (context: Context) => unknown;
/** Who may call a route: anyone, token holders, or (Search API) also identified clients. */
type AuthRule = "public" | "token" | "token-or-client-id";
type Route = { method: string; pattern: RegExp; handler: Handler; auth: AuthRule };

/**
 * The current UiTiD token path, and the pre-November-2024 path publiq still forwards.
 * See https://docs.publiq.be/docs/authentication/methods/client-access-token.
 */
const TOKEN_PATHS = new Set(["/realms/uitid/protocol/openid-connect/token", "/oauth/token"]);

/** Largest request body the mock accepts. Real event bodies are a few kilobytes. */
const MAX_BODY_BYTES = 1_000_000;
/** Image uploads may be larger: the image plus some room for the other form fields. */
const MAX_UPLOAD_BYTES = MAX_IMAGE_BYTES + 100_000;

/** Marker for handlers that answer `204 No Content`. */
const NO_CONTENT = Symbol("no-content");

/**
 * Starts an in-memory imitation of the publiq APIs this MCP server uses: the UiTiD token
 * endpoint, the Entry API event endpoints, the Search API and the Taxonomy API.
 *
 * Responses follow the shapes documented on https://docs.publiq.be, including RFC 7807 errors.
 * Data lives in memory and is lost on close.
 */
export async function startMockServer(options: MockServerOptions = {}): Promise<MockServer> {
  const now = options.now ?? (() => new Date());
  const tokenTtlSeconds = options.tokenTtlSeconds ?? DEFAULT_TOKEN_TTL_SECONDS;
  const tokens = new Map<string, { client: string; expiresAt: number }>();

  const httpServer = createServer();
  await new Promise<void>((resolve) => httpServer.listen(options.port ?? 0, "127.0.0.1", resolve));
  const { port } = httpServer.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;
  const images = new ImageStore(baseUrl);
  const store = new EventStore(baseUrl, now, images);
  const organizers = new OrganizerStore(baseUrl, images, now);
  const routes = defineRoutes({ store, organizers, images }, now);

  httpServer.on("request", (request, response) => {
    void handle(request, response).catch((error: unknown) => {
      // Unexpected errors go to stderr; the response carries no internals.
      if (!(error instanceof MockProblem)) console.error("publiq mock:", error);
      const problem =
        error instanceof MockProblem
          ? error.problem
          : { status: 500, title: "Internal mock error", detail: "See the mock's log." };
      send(response, problem.status, problem, "application/problem+json");
    });
  });

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    // Only answer requests addressed to this mock, so a web page that rebinds its own domain
    // name to 127.0.0.1 (DNS rebinding) cannot use it.
    if (!isOwnHost(request.headers.host, port)) {
      throw new MockProblem({ status: 421, title: "Misdirected Request" });
    }
    const url = new URL(request.url ?? "/", baseUrl);
    const rawBody = await readBody(
      request,
      url.pathname === "/images" ? MAX_UPLOAD_BYTES : MAX_BODY_BYTES,
    );

    if (request.method === "POST" && TOKEN_PATHS.has(url.pathname)) {
      issueToken(new URLSearchParams(rawBody.toString("utf8")), response);
      return;
    }

    const match = findRoute(routes, request.method ?? "GET", url.pathname);
    if (!match) throw notFound(`No mock route for ${request.method ?? "GET"} ${url.pathname}.`);

    const client = authenticate(match.route.auth, request.headers);
    const contentType = request.headers["content-type"] ?? "";
    const result: unknown = await match.route.handler({
      params: match.params,
      query: url.searchParams,
      body: isMultipart(contentType) ? undefined : parseJson(rawBody.toString("utf8")),
      rawBody,
      contentType,
      client,
    });
    if (result === NO_CONTENT) send(response, 204);
    else send(response, request.method === "POST" ? 201 : 200, result);
  }

  function issueToken(form: URLSearchParams, response: ServerResponse): void {
    const valid =
      form.get("grant_type") === "client_credentials" &&
      form.get("client_id") === MOCK_CLIENT_ID &&
      form.get("client_secret") === MOCK_CLIENT_SECRET;
    if (!valid) {
      send(response, 401, {
        error: "invalid_client",
        error_description: "Invalid client credentials",
      });
      return;
    }
    // Forget expired tokens, so a long-running mock does not grow without bound.
    for (const [issued, { expiresAt }] of tokens) {
      if (expiresAt <= now().getTime()) tokens.delete(issued);
    }
    const token = randomUUID();
    tokens.set(token, {
      client: `${MOCK_CLIENT_ID}@clients`,
      expiresAt: now().getTime() + tokenTtlSeconds * 1000,
    });
    send(response, 200, { access_token: token, token_type: "Bearer", expires_in: tokenTtlSeconds });
  }

  /** Returns the calling client, or throws 401, following the route's authentication rule. */
  function authenticate(rule: AuthRule, headers: IncomingMessage["headers"]): string {
    if (rule === "public") return "";
    // Search API also accepts plain client identification instead of a token.
    if (rule === "token-or-client-id" && headers["x-client-id"] === MOCK_CLIENT_ID) {
      return `${MOCK_CLIENT_ID}@clients`;
    }
    const issued = tokens.get(headers.authorization?.replace(/^Bearer /, "") ?? "");
    if (!issued || issued.expiresAt <= now().getTime()) throw unauthorized();
    return issued.client;
  }

  return {
    urls: { auth: baseUrl, entry: baseUrl, search: baseUrl, taxonomy: baseUrl },
    store,
    organizers,
    close: () =>
      new Promise((resolve, reject) => {
        httpServer.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}

function route(method: string, path: string, handler: Handler, auth: AuthRule = "token"): Route {
  return { method, pattern: new RegExp(`^${path}$`), handler, auth };
}

interface Stores {
  store: EventStore;
  organizers: OrganizerStore;
  images: ImageStore;
}

function defineRoutes({ store, organizers, images }: Stores, now: () => Date): Route[] {
  const EVENT = "/events/([^/]+)";
  /** Runs a change on an event the caller may edit, answering 204. */
  const edit =
    (change: (context: Context, event: ReturnType<EventStore["get"]>) => void): Handler =>
    (context) => {
      store.update(context.params[0] ?? "", context.client, (event) => {
        change(context, event);
      });
      return NO_CONTENT;
    };

  return [
    route("GET", "/terms", () => ({ terms: store.terms }), "public"),
    route(
      "GET",
      "/events/?",
      ({ query }) => searchEvents(store.allEvents(), query, now()),
      "token-or-client-id",
    ),
    route(
      "GET",
      "/places/?",
      ({ query }) => searchPlaces(store.allPlaces(), query),
      "token-or-client-id",
    ),
    route("POST", "/events", ({ body, client }) => {
      const event = store.create(body, client);
      const id = event["@id"].split("/").at(-1);
      return {
        id,
        eventId: id,
        url: event["@id"],
        commandId: "00000000-0000-0000-0000-000000000000",
      };
    }),
    route("GET", EVENT, ({ params }) => store.get(params[0] ?? ""), "public"),
    route(
      "DELETE",
      EVENT,
      edit((_context, event) => {
        event.workflowStatus = "DELETED";
      }),
    ),
    route(
      "PUT",
      `${EVENT}/workflow-status`,
      edit(({ body }, event) => store.setWorkflowStatus(event, body)),
    ),
    route(
      "PUT",
      `${EVENT}/calendar`,
      edit(({ body }, event) => store.setCalendar(event, body)),
    ),
    route(
      "PUT",
      `${EVENT}/status`,
      edit(({ body }, event) => store.setStatus(event, body)),
    ),
    route(
      "PUT",
      `${EVENT}/booking-availability`,
      edit(({ body }, event) => store.setBookingAvailability(event, body)),
    ),
    route(
      "PUT",
      `${EVENT}/name/([^/]+)`,
      edit(({ body, params }, event) => store.setLocalized(event, "name", params[1] ?? "", body)),
    ),
    route(
      "PUT",
      `${EVENT}/description/([^/]+)`,
      edit(({ body, params }, event) =>
        store.setLocalized(event, "description", params[1] ?? "", body),
      ),
    ),
    route(
      "PUT",
      `${EVENT}/typical-age-range`,
      edit(({ body }, event) => store.setProperty(event, "typicalAgeRange", body)),
    ),
    route(
      "PUT",
      `${EVENT}/price-info`,
      edit(({ body }, event) => store.setProperty(event, "priceInfo", body)),
    ),
    route(
      "PUT",
      `${EVENT}/booking-info`,
      edit(({ body }, event) => store.setProperty(event, "bookingInfo", body)),
    ),
    route(
      "PUT",
      `${EVENT}/contact-point`,
      edit(({ body }, event) => store.setProperty(event, "contactPoint", body)),
    ),
    route(
      "PUT",
      `${EVENT}/type/([^/]+)`,
      edit(({ params }, event) => store.setTerm(event, "eventtype", params[1] ?? "")),
    ),
    route(
      "PUT",
      `${EVENT}/theme/([^/]+)`,
      edit(({ params }, event) => store.setTerm(event, "theme", params[1] ?? "")),
    ),
    route(
      "PUT",
      `${EVENT}/location/([^/]+)`,
      edit(({ params }, event) => store.setLocation(event, params[1] ?? "")),
    ),
    route(
      "PUT",
      `${EVENT}/organizer/([^/]+)`,
      edit(({ params }, event) => store.setOrganizer(event, params[1] ?? "")),
    ),
    route(
      "PUT",
      `${EVENT}/labels/([^/]+)`,
      edit(({ params }, event) => store.addLabel(event, params[1] ?? "")),
    ),
    route(
      "DELETE",
      `${EVENT}/labels/([^/]+)`,
      edit(({ params }, event) => store.removeLabel(event, params[1] ?? "")),
    ),
    route(
      "POST",
      `${EVENT}/images`,
      edit(({ body }, event) => images.link(event, EVENT_GALLERY, body)),
    ),
    route(
      "PUT",
      `${EVENT}/images/main`,
      edit(({ body }, event) => images.setMain(event, EVENT_GALLERY, body)),
    ),
    route(
      "DELETE",
      `${EVENT}/images/([^/]+)`,
      edit(({ params }, event) => images.unlink(event, EVENT_GALLERY, params[1] ?? "")),
    ),
    route("POST", "/images", async ({ body, rawBody, contentType }) => {
      const image = isMultipart(contentType)
        ? images.upload(await parseForm(rawBody, contentType))
        : images.importFromUrl(body);
      // The OpenAPI spec names the id `imageId`, the images guide `id`: send both.
      return { "@id": image["@id"], imageId: image.id, id: image.id };
    }),
    route(
      "GET",
      "/organizers/?",
      ({ query }) => searchOrganizers(organizers.all(), query),
      "token-or-client-id",
    ),
    route("POST", "/organizers", ({ body, client }) => {
      const organizer = organizers.create(body, client);
      const id = organizer["@id"].split("/").at(-1);
      return {
        id,
        organizerId: id,
        url: organizer["@id"],
        commandId: "00000000-0000-0000-0000-000000000000",
      };
    }),
    route("GET", "/organizers/([^/]+)", ({ params }) => organizers.get(params[0] ?? ""), "public"),
  ];
}

function findRoute(routes: Route[], method: string, pathname: string) {
  for (const candidate of routes) {
    if (candidate.method !== method) continue;
    const match = candidate.pattern.exec(pathname);
    if (match) return { route: candidate, params: match.slice(1).map(decodePathParam) };
  }
  return undefined;
}

/** Decodes a path parameter; malformed percent-encoding (`%zz`) is a 404, as on publiq. */
function decodePathParam(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    throw notFound(`"${value}" is not a valid path segment.`);
  }
}

function isOwnHost(host: string | undefined, port: number): boolean {
  return host === `127.0.0.1:${port}` || host === `localhost:${port}`;
}

/**
 * Reads the request body, refusing anything above `limit` bytes with a 413.
 * An oversized body is read to the end but not kept, so memory stays bounded and the client
 * still receives the 413 instead of a reset connection.
 */
async function readBody(request: IncomingMessage, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += (chunk as Buffer).length;
    if (size <= limit) chunks.push(chunk as Buffer);
  }
  if (size > limit) {
    throw new MockProblem({
      status: 413,
      title: "Payload Too Large",
      detail: `Request bodies are limited to ${limit} bytes.`,
    });
  }
  return Buffer.concat(chunks);
}

function isMultipart(contentType: string): boolean {
  return contentType.toLowerCase().startsWith("multipart/form-data");
}

/**
 * Parses a `multipart/form-data` body with the platform's own parser. Its documentation advises
 * a streaming parser for production servers; this mock only parses bodies it already capped at
 * {@link MAX_UPLOAD_BYTES}, from a local client, so the built-in parser is enough.
 */
async function parseForm(rawBody: Buffer, contentType: string): Promise<FormData> {
  try {
    // oxlint-disable-next-line no-deprecated -- see the function comment.
    return await new Response(rawBody, { headers: { "content-type": contentType } }).formData();
  } catch {
    throw new MockProblem({
      type: "https://api.publiq.be/probs/body/invalid-syntax",
      title: "Invalid body syntax",
      status: 400,
      detail: "The given request body could not be parsed as multipart/form-data.",
    });
  }
}

function parseJson(text: string): unknown {
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    throw invalidSyntax();
  }
}

function send(
  response: ServerResponse,
  status: number,
  body?: unknown,
  contentType = "application/json",
): void {
  if (body === undefined) {
    response.writeHead(status).end();
    return;
  }
  response.writeHead(status, { "content-type": contentType }).end(JSON.stringify(body));
}
