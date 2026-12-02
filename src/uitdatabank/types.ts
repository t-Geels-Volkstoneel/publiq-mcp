import type {
  Address,
  BookingAvailability,
  BookingInfo,
  Calendar,
  ContactPoint,
  Language,
  LocalizedText,
  PriceInfo,
  Status,
  WorkflowStatus,
} from "./schemas.js";

/** A JSON-LD reference to another UiTdatabank resource. */
interface Reference {
  "@id": string;
}

/** Request body of `POST /events`. */
export type NewEvent = Calendar & {
  mainLanguage: Language;
  name: LocalizedText;
  terms: { id: string; domain?: "eventtype" | "theme" }[];
  location: Reference;
  description?: LocalizedText;
  organizer?: Reference;
  typicalAgeRange?: string;
  priceInfo?: PriceInfo;
  bookingInfo?: BookingInfo;
  contactPoint?: ContactPoint;
  labels?: string[];
  /** Images, by reference; the first one becomes the main image. */
  mediaObject?: Reference[];
  workflowStatus?: WorkflowStatus;
  availableFrom?: string;
};

/** Request body of `POST /organizers`, in the current (non-deprecated) format. */
export interface NewOrganizer {
  mainLanguage: Language;
  name: LocalizedText;
  /** The organizer's website. publiq keeps organizers unique by this URL. */
  url: string;
  description?: LocalizedText;
  address?: Partial<Record<Language, Address>>;
  contactPoint?: ContactPoint;
  /** Images, by reference; the first one becomes the main image. */
  images?: Reference[];
}

/** Metadata of an image to upload with `POST /images`. */
export interface ImageMetadata {
  description: string;
  copyrightHolder: string;
  language: Language;
  isAiGenerated?: boolean;
}

/** Where the image comes from: a public URL publiq downloads, or the bytes of a file. */
export type ImageSource = { url: string } | { file: Blob; fileName: string };

/**
 * An event as returned by `GET /events/{id}` or the Search API. Only the properties this
 * server reads are typed; the API returns many more, which are passed through untouched.
 */
export interface EventDocument {
  "@id": string;
  mainLanguage: Language;
  name: LocalizedText;
  workflowStatus: WorkflowStatus;
  calendarType: Calendar["calendarType"];
  startDate?: string;
  endDate?: string;
  status?: Status;
  bookingAvailability?: BookingAvailability;
  location?: { "@id": string; name?: LocalizedText; address?: PlaceDocument["address"] };
  terms?: { id: string; label?: string; domain?: string }[];
  labels?: string[];
  availableFrom?: string;
  availableTo?: string;
  [property: string]: unknown;
}

/** A place as returned by the Search API with `embed=true`. */
export interface PlaceDocument {
  "@id": string;
  name: LocalizedText;
  address?: Partial<
    Record<
      Language,
      {
        streetAddress?: string;
        postalCode?: string;
        addressLocality?: string;
        addressCountry?: string;
      }
    >
  >;
  [property: string]: unknown;
}

/** An organizer as returned by the Search API with `embed=true`. */
export interface OrganizerDocument {
  "@id": string;
  mainLanguage?: Language;
  name: LocalizedText;
  /** The organizer's website. */
  url?: string;
  address?: PlaceDocument["address"];
  [property: string]: unknown;
}

/** A Search API result page (Hydra `PagedCollection`). */
export interface PagedCollection<T> {
  itemsPerPage: number;
  totalItems: number;
  member: T[];
}

/** A taxonomy term, e.g. an event type or theme. */
export interface Term {
  id: string;
  domain: string;
  name: LocalizedText;
  scope: string[];
}
