import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  addressSchema,
  contactPointSchema,
  languageSchema,
  localizedTextSchema,
  webUrlSchema,
} from "../uitdatabank/schemas.js";
import type { OrganizerDocument } from "../uitdatabank/types.js";
import organizersFixture from "./fixtures/organizers.json" with { type: "json" };
import { ORGANIZER_GALLERY, type ImageStore } from "./image-store.js";
import { invalidData, MockProblem, notFound, parseBody } from "./problems.js";

/**
 * `POST /organizers` body. Both the current format (`url`, localized `name`) and the deprecated
 * one used in publiq's "create an organizer" guide (`website`, plain-string `name`) are accepted.
 */
const newOrganizerSchema = z.object({
  mainLanguage: languageSchema,
  url: webUrlSchema.optional(),
  website: webUrlSchema.optional(),
  name: z.union([z.string().trim().min(1), localizedTextSchema]),
  description: localizedTextSchema.optional(),
  address: z.partialRecord(languageSchema, addressSchema).optional(),
  contactPoint: contactPointSchema.optional(),
  images: z.array(z.object({ "@id": z.string() })).optional(),
});

/**
 * In-memory implementation of creating and reading organizers.
 * See https://docs.publiq.be/docs/uitdatabank/entry-api/organizers/create.
 */
export class OrganizerStore {
  private readonly organizers = new Map<string, OrganizerDocument>();

  constructor(
    private readonly baseUrl: string,
    private readonly images: ImageStore,
    private readonly now: () => Date = () => new Date(),
  ) {
    for (const { id, ...organizer } of organizersFixture.organizers) {
      this.organizers.set(id, { ...organizer, "@id": this.url(id) } as OrganizerDocument);
    }
  }

  all(): OrganizerDocument[] {
    return [...this.organizers.values()];
  }

  get(organizerId: string): OrganizerDocument {
    const organizer = this.organizers.get(organizerId);
    if (!organizer) throw notFound(`The organizer with id "${organizerId}" was not found.`);
    return organizer;
  }

  /** Implements `POST /organizers`, including publiq's unique-website rule. */
  create(body: unknown, creator: string): OrganizerDocument {
    const input = parseBody(newOrganizerSchema, body);
    const website = input.url ?? input.website;
    if (!website) throw invalidData([{ jsonPointer: "/url", error: "The url is required." }]);
    const name = typeof input.name === "string" ? { [input.mainLanguage]: input.name } : input.name;
    if (!name[input.mainLanguage]) {
      throw invalidData([
        { jsonPointer: `/name/${input.mainLanguage}`, error: "Required in mainLanguage." },
      ]);
    }
    if (this.all().some((existing) => sameWebsite(existing.url, website))) {
      throw new MockProblem({
        type: "https://api.publiq.be/probs/uitdatabank/duplicate-url",
        title: "Duplicate URL",
        status: 400,
        detail: `An organizer with url ${website} already exists.`,
      });
    }
    const images = this.images.resolve(input.images ?? [], "/images");

    const id = randomUUID();
    const timestamp = this.now().toISOString();
    const organizer: OrganizerDocument = {
      "@id": this.url(id),
      "@context": "/contexts/organizer",
      mainLanguage: input.mainLanguage,
      name,
      url: website,
      workflowStatus: "ACTIVE",
      created: timestamp,
      modified: timestamp,
      creator,
      languages: [input.mainLanguage],
      completedLanguages: [input.mainLanguage],
    };
    if (input.description) organizer.description = input.description;
    if (input.address) organizer.address = input.address;
    if (input.contactPoint) organizer.contactPoint = input.contactPoint;
    this.images.setImages(organizer, ORGANIZER_GALLERY, images);
    this.organizers.set(id, organizer);
    return organizer;
  }

  private url(id: string): string {
    return new URL(`/organizers/${id}`, this.baseUrl).href;
  }
}

/**
 * Compares websites the way Search API's `website` filter does: ignoring the scheme, `www.`,
 * letter case and a trailing slash.
 */
export function sameWebsite(a: string | undefined, b: string): boolean {
  return a !== undefined && normalizeWebsite(a) === normalizeWebsite(b);
}

function normalizeWebsite(website: string): string {
  return website
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .replace(/\/+$/, "");
}
