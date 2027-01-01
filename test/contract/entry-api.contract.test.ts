/**
 * Contract test: every request body the MCP server sends to the Entry API must validate
 * against publiq's official JSON schemas (https://github.com/cultuurnet/apidocs).
 *
 * This guards against the mock and the client sharing the same wrong assumption.
 * Run with `npm run test:contract`, which downloads the schemas first.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Ajv2020 } from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { newEventInput, startHarness, type Harness } from "../harness.js";

const APIDOCS = "node_modules/.cache/publiq-apidocs/projects/uitdatabank";
const SCHEMA_BASE = "https://apidocs.publiq.test/models/";

interface OpenApiOperation {
  requestBody?: { content?: Record<string, { schema?: object }> };
}
type OpenApi = { paths: Record<string, Record<string, OpenApiOperation>> };

interface RecordedRequest {
  method: string;
  path: string;
  body: unknown;
}

/** Loads every model as an addressable schema, so their relative `$ref`s resolve. */
function createValidator() {
  const ajv = new Ajv2020({
    strict: false,
    allErrors: true,
    // A few publiq models use OpenAPI-only keywords that are not valid JSON Schema.
    validateSchema: false,
  });
  addFormats.default(ajv);
  for (const file of readdirSync(join(APIDOCS, "models"))) {
    const schema = JSON.parse(readFileSync(join(APIDOCS, "models", file), "utf8")) as object;
    ajv.addSchema({ ...schema, $id: SCHEMA_BASE + file });
  }
  return ajv;
}

function loadSpec(): OpenApi {
  return JSON.parse(readFileSync(join(APIDOCS, "reference/entry.json"), "utf8")) as OpenApi;
}

/** Number of `{placeholders}` in a path template. */
const placeholders = (template: string) => template.split("{").length;

/**
 * Finds the OpenAPI path template (e.g. `/events/{eventId}/name/{language}`) matching a path.
 * Templates with fewer placeholders win, so `/images/main` is not taken for `/images/{imageId}`.
 */
function findOperation(spec: OpenApi, method: string, path: string) {
  const templates = Object.entries(spec.paths).toSorted(
    ([a], [b]) => placeholders(a) - placeholders(b),
  );
  for (const [template, operations] of templates) {
    const pattern = new RegExp(`^${template.replaceAll(/\{[^}]+\}/g, "[^/]+")}$`);
    const operation = operations[method.toLowerCase()];
    if (pattern.test(path) && operation) return { template, operation };
  }
  return undefined;
}

describe("Entry API request bodies match publiq's official schemas", () => {
  let harness: Harness;
  const requests: RecordedRequest[] = [];
  const realFetch = globalThis.fetch;

  beforeAll(async () => {
    harness = await startHarness();
    globalThis.fetch = (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input.toString());
      if (url.href.startsWith(harness.mock.urls.entry) && typeof init?.body === "string") {
        requests.push({
          method: init.method ?? "GET",
          path: url.pathname,
          body: JSON.parse(init.body) as unknown,
        });
      }
      return realFetch(input, init);
    };

    const { id } = await harness.callJson<{ id: string }>(
      "create_event",
      newEventInput({
        description: "Beschrijving",
        typicalAgeRange: "6-12",
        priceInfo: [
          { category: "base", price: 10 },
          { category: "tariff", price: 5, name: { nl: "Kinderen" } },
        ],
        bookingInfo: { url: "https://example.com/tickets", urlLabel: { nl: "Tickets" } },
        contactPoint: { email: ["info@example.com"] },
        labels: ["zomer"],
        publish: true,
        availableFrom: "2099-01-01T00:00:00+01:00",
      }),
    );
    await harness.callJson("update_event", {
      eventId: id,
      name: { fr: "Nom" },
      description: { en: "Description" },
      calendar: {
        calendarType: "periodic",
        startDate: "2099-01-01T00:00:00+01:00",
        endDate: "2099-12-31T23:59:00+01:00",
        openingHours: [{ opens: "10:00", closes: "17:00", dayOfWeek: ["monday", "tuesday"] }],
      },
      status: { type: "TemporarilyUnavailable", reason: { nl: "Uitgesteld" } },
      bookingAvailability: { type: "Unavailable" },
      typicalAgeRange: "-",
      priceInfo: [{ category: "base", price: 0 }],
      bookingInfo: { phone: "+32 9 123 45 67" },
      contactPoint: { url: ["https://example.com"] },
    });
    await harness.callJson("update_event", {
      eventId: id,
      bookingInfo: { url: "https://example.com/tickets" },
    });
    await harness.callJson("update_event", {
      eventId: id,
      calendar: {
        calendarType: "multiple",
        subEvent: [
          { startDate: "2099-07-01T20:00:00+02:00", endDate: "2099-07-01T22:00:00+02:00" },
          { startDate: "2099-07-02T20:00:00+02:00", endDate: "2099-07-02T22:00:00+02:00" },
        ],
      },
    });
    const draft = await harness.callJson<{ id: string }>("create_event", newEventInput());
    await harness.callJson("publish_event", { eventId: draft.id });

    const upload = (url: string) =>
      harness.callJson<{ imageId: string }>("upload_image", {
        url,
        description: "Het podium",
        copyrightHolder: "Fotograaf",
        isAiGenerated: false,
      });
    const first = await upload("https://example.com/one.jpg");
    const second = await upload("https://example.com/two.jpg");
    const withImage = await harness.callJson<{ id: string }>(
      "create_event",
      newEventInput({ imageIds: [first.imageId] }),
    );
    await harness.callJson("update_event", {
      eventId: withImage.id,
      addImages: [second.imageId],
      mainImageId: second.imageId,
    });
    await harness.callJson("create_organizer", {
      name: "Jeugdhuis De Kelder",
      website: "https://dekelder.example.org",
      description: "Jeugdhuis in het centrum.",
      address: { streetAddress: "Kerkstraat 1", postalCode: "9000", addressLocality: "Gent" },
      contactPoint: { phone: ["+32 9 123 45 67"] },
      imageIds: [first.imageId],
    });
  });

  afterAll(async () => {
    globalThis.fetch = realFetch;
    await harness.close();
  });

  it("exercised every Entry API endpoint that takes a body", () => {
    const spec = loadSpec();
    const covered = new Set(
      requests.map((request) => findOperation(spec, request.method, request.path)?.template),
    );
    expect([...covered].toSorted((a, b) => String(a).localeCompare(String(b)))).toEqual([
      "/events",
      "/events/{eventId}/booking-availability",
      "/events/{eventId}/booking-info",
      "/events/{eventId}/calendar",
      "/events/{eventId}/contact-point",
      "/events/{eventId}/description/{language}",
      "/events/{eventId}/images",
      "/events/{eventId}/images/main",
      "/events/{eventId}/name/{language}",
      "/events/{eventId}/price-info",
      "/events/{eventId}/status",
      "/events/{eventId}/typical-age-range",
      "/events/{eventId}/workflow-status",
      "/images",
      "/organizers",
    ]);
  });

  it("validates every recorded body against the documented request schema", () => {
    const spec = loadSpec();
    const ajv = createValidator();
    const failures: string[] = [];

    for (const request of requests) {
      const found = findOperation(spec, request.method, request.path);
      const schema = found?.operation.requestBody?.content?.["application/json"]?.schema;
      if (!found || !schema) {
        failures.push(`${request.method} ${request.path}: no documented request schema`);
        continue;
      }
      // The spec refers to models as "../models/x.json"; point those at the loaded schemas.
      const validate = ajv.compile(
        JSON.parse(JSON.stringify(schema).replaceAll("../models/", SCHEMA_BASE)) as object,
      );
      if (!validate(request.body)) {
        failures.push(
          `${request.method} ${found.template}: ${ajv.errorsText(validate.errors)}\n${JSON.stringify(request.body)}`,
        );
      }
    }
    expect(failures).toEqual([]);
  });
});
