import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  copyrightHolderSchema,
  languageSchema,
  uuidSchema,
  webUrlSchema,
} from "../uitdatabank/schemas.js";
import { fileInvalidType, invalidData, notFound, parseBody } from "./problems.js";

/** publiq's limit on uploaded images, in bytes. */
export const MAX_IMAGE_BYTES = 21_000_000;
const IMAGE_TYPES: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpeg",
  "image/gif": "gif",
};

/** An uploaded image as it appears in `mediaObject` (events) and `images` (organizers). */
interface ImageObject {
  "@id": string;
  "@type": "schema:ImageObject";
  id: string;
  contentUrl: string;
  thumbnailUrl: string;
  description: string;
  copyrightHolder: string;
  inLanguage: string;
  isAiGenerated?: boolean;
}

/** Where a document keeps its images and its main image: events and organizers differ. */
interface Gallery {
  list: "mediaObject" | "images";
  main: "image" | "mainImage";
}
export const EVENT_GALLERY: Gallery = { list: "mediaObject", main: "image" };
export const ORGANIZER_GALLERY: Gallery = { list: "images", main: "mainImage" };

const description = z.string().trim().min(1);

/** `POST /images` with a JSON body: publiq downloads the image from `contentUrl`. */
const urlImportSchema = z.object({
  contentUrl: webUrlSchema,
  description,
  copyrightHolder: copyrightHolderSchema,
  inLanguage: languageSchema,
  isAiGenerated: z.boolean().optional(),
});

/** The text fields of a multipart `POST /images`. Note `language`, not `inLanguage`. */
const uploadFieldsSchema = z.object({
  description,
  copyrightHolder: copyrightHolderSchema,
  language: languageSchema,
  isAiGenerated: z
    .enum(["true", "false"])
    .transform((value) => value === "true")
    .optional(),
});

/** The body of `POST /events/{id}/images` and `PUT /events/{id}/images/main`. */
const mediaObjectIdSchema = z.object({ mediaObjectId: uuidSchema });

/**
 * In-memory implementation of `POST /images` and of linking images to events and organizers.
 * See https://docs.publiq.be/docs/uitdatabank/entry-api/shared/images.
 */
export class ImageStore {
  private readonly images = new Map<string, ImageObject>();

  constructor(private readonly baseUrl: string) {}

  /** `POST /images` with `application/json`. */
  importFromUrl(body: unknown): ImageObject {
    const input = parseBody(urlImportSchema, body);
    // The mock downloads nothing. Hosts under the reserved `.invalid` TLD (RFC 2606) stand in
    // for URLs publiq cannot download, so tests can trigger that error.
    if (new URL(input.contentUrl).hostname.endsWith(".invalid")) throw fileInvalidType();
    const extension = /\.(png|gif|jpe?g)$/i.exec(new URL(input.contentUrl).pathname)?.[1];
    return this.store(extension?.toLowerCase().replace("jpg", "jpeg") ?? "jpeg", {
      description: input.description,
      copyrightHolder: input.copyrightHolder,
      inLanguage: input.inLanguage,
      isAiGenerated: input.isAiGenerated,
    });
  }

  /** `POST /images` with `multipart/form-data`. */
  upload(form: FormData): ImageObject {
    const file = form.get("file");
    if (!(file instanceof Blob) || file.size === 0) {
      throw invalidData([{ jsonPointer: "/file", error: "A file is required." }]);
    }
    const extension = IMAGE_TYPES[file.type];
    if (!extension || file.size > MAX_IMAGE_BYTES) {
      throw invalidData([
        {
          jsonPointer: "/file",
          error: `Only png, jpeg and gif files up to ${MAX_IMAGE_BYTES} bytes are allowed.`,
        },
      ]);
    }
    const fields = Object.fromEntries(
      [...form.entries()].filter(([, value]) => typeof value === "string"),
    );
    const input = parseBody(uploadFieldsSchema, fields);
    return this.store(extension, {
      description: input.description,
      copyrightHolder: input.copyrightHolder,
      inLanguage: input.language,
      isAiGenerated: input.isAiGenerated,
    });
  }

  /** Resolves image references on a create (`mediaObject` or `images`) to image objects. */
  resolve(references: { "@id": string }[], pointer: string): ImageObject[] {
    return references.map((reference, index) => {
      const image = this.images.get(reference["@id"].split("/").at(-1) ?? "");
      if (!image) {
        throw invalidData([
          { jsonPointer: `${pointer}/${index}/@id`, error: "Image does not exist." },
        ]);
      }
      return image;
    });
  }

  /** Stores the images on a document; the first becomes the main image. */
  setImages(document: Record<string, unknown>, gallery: Gallery, images: ImageObject[]): void {
    if (images.length === 0) {
      Reflect.deleteProperty(document, gallery.list);
      Reflect.deleteProperty(document, gallery.main);
      return;
    }
    document[gallery.list] = images;
    document[gallery.main] = images[0]?.contentUrl;
  }

  /** `POST /events/{id}/images`: links one more image. Linking it twice changes nothing. */
  link(document: Record<string, unknown>, gallery: Gallery, body: unknown): void {
    const { mediaObjectId } = parseBody(mediaObjectIdSchema, body);
    const image = this.images.get(mediaObjectId);
    if (!image) {
      throw invalidData([{ jsonPointer: "/mediaObjectId", error: "Image does not exist." }]);
    }
    const current = imagesOf(document, gallery);
    if (current.some((linked) => linked.id === mediaObjectId)) return;
    this.setImages(document, gallery, [...current, image]);
  }

  /** `PUT /events/{id}/images/main`: the image must already be linked. */
  setMain(document: Record<string, unknown>, gallery: Gallery, body: unknown): void {
    const { mediaObjectId } = parseBody(mediaObjectIdSchema, body);
    const current = imagesOf(document, gallery);
    const main = current.find((image) => image.id === mediaObjectId);
    if (!main) {
      throw invalidData([
        { jsonPointer: "/mediaObjectId", error: "The image is not linked to this item." },
      ]);
    }
    this.setImages(document, gallery, [main, ...current.filter((image) => image !== main)]);
  }

  /** `DELETE /events/{id}/images/{imageId}`: unlinks; the image itself is kept. */
  unlink(document: Record<string, unknown>, gallery: Gallery, imageId: string): void {
    const current = imagesOf(document, gallery);
    if (!current.some((image) => image.id === imageId)) {
      throw notFound(`Image "${imageId}" is not linked to this item.`);
    }
    this.setImages(
      document,
      gallery,
      current.filter((image) => image.id !== imageId),
    );
  }

  private store(
    extension: string,
    metadata: Pick<ImageObject, "description" | "copyrightHolder" | "inLanguage" | "isAiGenerated">,
  ): ImageObject {
    const id = randomUUID();
    const contentUrl = new URL(`/media/${id}.${extension}`, this.baseUrl).href;
    const image: ImageObject = {
      "@id": new URL(`/images/${id}`, this.baseUrl).href,
      "@type": "schema:ImageObject",
      id,
      contentUrl,
      thumbnailUrl: contentUrl,
      ...metadata,
    };
    if (image.isAiGenerated === undefined) delete image.isAiGenerated;
    this.images.set(id, image);
    return image;
  }
}

function imagesOf(document: Record<string, unknown>, gallery: Gallery): ImageObject[] {
  const images = document[gallery.list];
  return Array.isArray(images) ? (images as ImageObject[]) : [];
}
