// fallow-ignore-file unused-class-member -- methods are called through the UitdatabankClients
// interface and the event-update planners, which fallow does not trace.
import type { PubliqHttpClient } from "../http/publiq-http-client.js";
import type {
  BookingAvailability,
  BookingInfo,
  Calendar,
  ContactPoint,
  Language,
  PriceInfo,
  Status,
} from "./schemas.js";
import { withBasePriceName } from "./schemas.js";
import type { EventDocument, ImageMetadata, ImageSource, NewEvent, NewOrganizer } from "./types.js";

/** Response of a create call: the new resource's id and URL. */
interface Created {
  id: string;
  url: string;
}

interface CreateEventResponse {
  id?: string;
  eventId?: string;
  url: string;
}

/** Response of `POST /organizers`; `organizerId` is the deprecated name of `id`. */
interface CreateOrganizerResponse {
  id?: string;
  organizerId?: string;
  url: string;
}

/**
 * Response of `POST /images`. The OpenAPI spec names the id `imageId`, the images guide shows
 * `id`: accept either.
 */
interface UploadImageResponse {
  "@id": string;
  imageId?: string;
  id?: string;
}

/**
 * Encodes one URL path segment, such as an id or a label.
 *
 * `encodeURIComponent` leaves `.` and `..` alone, and `new URL()` then resolves them like
 * directory names: `/events/<id>/labels/..` becomes `/events/<id>/`, which is the delete
 * endpoint. Such values are never valid ids or labels, so they are refused.
 */
function segment(value: string): string {
  if (value === "." || value === "..") {
    throw new Error(`"${value}" is not a valid id or label.`);
  }
  return encodeURIComponent(value);
}

const eventPath = (eventId: string, suffix = "") => `/events/${segment(eventId)}${suffix}`;

/**
 * Typed wrapper around the event endpoints of the UiTdatabank Entry API.
 * See https://docs.publiq.be/docs/uitdatabank/entry-api/introduction.
 *
 * Every method throws {@link PubliqApiError} when the API rejects the request.
 */
export class EntryApi {
  /**
   * @param http - Authenticated client for the Entry API.
   * @param baseUrl - Entry API base URL, used to build JSON-LD references to places and organizers.
   */
  constructor(
    private readonly http: PubliqHttpClient,
    readonly baseUrl: string,
  ) {}

  /**
   * The same API, with every request aborted when `signal` is. Tools pass the MCP client's
   * cancellation signal, so a cancelled call stops instead of finishing in the background.
   */
  withSignal(signal: AbortSignal): EntryApi {
    return new EntryApi(this.http.withSignal(signal), this.baseUrl);
  }

  /** Builds the `@id` reference the Entry API expects for a place. */
  placeReference(placeId: string): { "@id": string } {
    return { "@id": new URL(`/places/${segment(placeId)}`, this.baseUrl).href };
  }

  /** Builds the `@id` reference the Entry API expects for an organizer. */
  organizerReference(organizerId: string): { "@id": string } {
    return { "@id": new URL(`/organizers/${segment(organizerId)}`, this.baseUrl).href };
  }

  /** Builds the `@id` reference the Entry API expects for an uploaded image. */
  imageReference(imageId: string): { "@id": string } {
    return { "@id": new URL(`/images/${segment(imageId)}`, this.baseUrl).href };
  }

  /**
   * Uploads an image (`POST /images`), from a URL publiq downloads itself or from file bytes.
   * The result can then be linked to events and organizers.
   * See https://docs.publiq.be/docs/uitdatabank/entry-api/shared/images.
   */
  async uploadImage(source: ImageSource, metadata: ImageMetadata): Promise<Created> {
    const response =
      "url" in source
        ? await this.http.request<UploadImageResponse>("POST", "/images", {
            // The JSON variant calls the language `inLanguage`, the multipart one `language`.
            body: {
              contentUrl: source.url,
              description: metadata.description,
              copyrightHolder: metadata.copyrightHolder,
              inLanguage: metadata.language,
              isAiGenerated: metadata.isAiGenerated,
            },
          })
        : await this.http.request<UploadImageResponse>("POST", "/images", {
            form: imageForm(source.file, source.fileName, metadata),
          });
    const id = response.imageId ?? response.id;
    if (!id) throw new Error("Entry API uploaded the image but returned no id.");
    return { id, url: response["@id"] };
  }

  async createOrganizer(organizer: NewOrganizer): Promise<Created> {
    const response = await this.http.request<CreateOrganizerResponse>("POST", "/organizers", {
      body: organizer,
    });
    const id = response.id ?? response.organizerId;
    if (!id) throw new Error("Entry API created an organizer but returned no id.");
    return { id, url: response.url };
  }

  async createEvent(event: NewEvent): Promise<Created> {
    const response = await this.http.request<CreateEventResponse>("POST", "/events", {
      body: event,
    });
    // `eventId` is the deprecated name of `id`; accept either in case only one is sent.
    const id = response.id ?? response.eventId;
    if (!id) throw new Error("Entry API created an event but returned no id.");
    return { id, url: response.url };
  }

  async getEvent(eventId: string): Promise<EventDocument> {
    return this.http.request<EventDocument>("GET", eventPath(eventId));
  }

  /** Soft-deletes the event: its `workflowStatus` becomes `DELETED`. Irreversible. */
  async deleteEvent(eventId: string): Promise<void> {
    await this.http.request("DELETE", eventPath(eventId));
  }

  /** Publishes the event, optionally from a future moment on. */
  async publishEvent(eventId: string, availableFrom?: string): Promise<void> {
    await this.http.request("PUT", eventPath(eventId, "/workflow-status"), {
      body: { workflowStatus: "READY_FOR_VALIDATION", availableFrom },
    });
  }

  async updateName(eventId: string, language: Language, name: string): Promise<void> {
    await this.http.request("PUT", eventPath(eventId, `/name/${language}`), { body: { name } });
  }

  async updateDescription(eventId: string, language: Language, description: string): Promise<void> {
    await this.http.request("PUT", eventPath(eventId, `/description/${language}`), {
      body: { description },
    });
  }

  async updateCalendar(eventId: string, calendar: Calendar): Promise<void> {
    await this.http.request("PUT", eventPath(eventId, "/calendar"), { body: calendar });
  }

  /** Cancels, postpones or reinstates every date of the event. */
  async updateStatus(eventId: string, status: Status): Promise<void> {
    await this.http.request("PUT", eventPath(eventId, "/status"), { body: status });
  }

  async updateBookingAvailability(
    eventId: string,
    availability: BookingAvailability,
  ): Promise<void> {
    await this.http.request("PUT", eventPath(eventId, "/booking-availability"), {
      body: availability,
    });
  }

  async updateTypicalAgeRange(eventId: string, typicalAgeRange: string): Promise<void> {
    await this.http.request("PUT", eventPath(eventId, "/typical-age-range"), {
      body: { typicalAgeRange },
    });
  }

  async updatePriceInfo(eventId: string, priceInfo: PriceInfo): Promise<void> {
    await this.http.request("PUT", eventPath(eventId, "/price-info"), {
      body: withBasePriceName(priceInfo),
    });
  }

  async updateBookingInfo(eventId: string, bookingInfo: BookingInfo): Promise<void> {
    await this.http.request("PUT", eventPath(eventId, "/booking-info"), { body: bookingInfo });
  }

  async updateContactPoint(eventId: string, contactPoint: ContactPoint): Promise<void> {
    await this.http.request("PUT", eventPath(eventId, "/contact-point"), { body: contactPoint });
  }

  async updateEventType(eventId: string, termId: string): Promise<void> {
    await this.http.request("PUT", eventPath(eventId, `/type/${segment(termId)}`));
  }

  async updateTheme(eventId: string, termId: string): Promise<void> {
    await this.http.request("PUT", eventPath(eventId, `/theme/${segment(termId)}`));
  }

  async updateLocation(eventId: string, placeId: string): Promise<void> {
    await this.http.request("PUT", eventPath(eventId, `/location/${segment(placeId)}`));
  }

  async updateOrganizer(eventId: string, organizerId: string): Promise<void> {
    await this.http.request("PUT", eventPath(eventId, `/organizer/${segment(organizerId)}`));
  }

  /** Links an uploaded image to the event. The first image of an event becomes its main image. */
  async addImage(eventId: string, imageId: string): Promise<void> {
    await this.http.request("POST", eventPath(eventId, "/images"), {
      body: { mediaObjectId: imageId },
    });
  }

  async setMainImage(eventId: string, imageId: string): Promise<void> {
    await this.http.request("PUT", eventPath(eventId, "/images/main"), {
      body: { mediaObjectId: imageId },
    });
  }

  /** Unlinks the image from the event. The image itself stays in UiTdatabank. */
  async removeImage(eventId: string, imageId: string): Promise<void> {
    await this.http.request("DELETE", eventPath(eventId, `/images/${segment(imageId)}`));
  }

  async addLabel(eventId: string, label: string): Promise<void> {
    await this.http.request("PUT", eventPath(eventId, `/labels/${segment(label)}`));
  }

  async removeLabel(eventId: string, label: string): Promise<void> {
    await this.http.request("DELETE", eventPath(eventId, `/labels/${segment(label)}`));
  }
}

/** The `multipart/form-data` body of an image upload, with the field names the API expects. */
function imageForm(file: Blob, fileName: string, metadata: ImageMetadata): FormData {
  const form = new FormData();
  form.set("file", file, fileName);
  form.set("description", metadata.description);
  form.set("copyrightHolder", metadata.copyrightHolder);
  form.set("language", metadata.language);
  if (metadata.isAiGenerated !== undefined)
    form.set("isAiGenerated", String(metadata.isAiGenerated));
  return form;
}
