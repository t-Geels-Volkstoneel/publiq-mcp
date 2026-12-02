import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import {
  addressSchema,
  contactPointSchema,
  copyrightHolderSchema,
  languageSchema,
  LIMITS,
  uuidSchema,
  webUrlSchema,
} from "../../uitdatabank/schemas.js";
import { PubliqApiError } from "../../http/errors.js";
import type { ImageSource } from "../../uitdatabank/types.js";
import type { UitdatabankClients } from "../clients.js";
import { errorResult, jsonResult, runTool } from "../tool-result.js";
import { readImageFile } from "./image-file.js";
import { summarizeOrganizer } from "./summaries.js";

/** Ids of uploaded images, in order: the first becomes the main image. */
export const imageIds = z
  .array(uuidSchema)
  .min(1)
  .max(LIMITS.list)
  .transform((values) => [...new Set(values)]);

/**
 * publiq answers a URL it could not download with `file-invalid-type` ("The file could not be
 * downloaded correctly"), also when the file is a valid image. On io-test (December 2026) this
 * happened for Wikimedia, picsum.photos (a redirect) and an old images-test.uitdatabank.be URL,
 * while a direct PNG on w3.org worked. The type is listed under `POST /images` in
 * https://github.com/cultuurnet/apidocs (projects/uitdatabank/reference/entry.json).
 */
const FILE_INVALID_TYPE = "https://api.publiq.be/probs/body/file-invalid-type";
const FAILED_DOWNLOAD_HINT =
  "publiq could not download a PNG, JPEG or GIF from this URL. Sites that block automated " +
  "downloads or redirect often cause this. Use a direct link to the image file, or download it " +
  "and upload it with filePath instead.";

function isFailedDownload(error: unknown): error is PubliqApiError {
  return error instanceof PubliqApiError && error.problem.type === FILE_INVALID_TYPE;
}

const WRITE = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: true,
} as const;

/** Registers `upload_image` and `create_organizer`. Skipped in read-only mode. */
export function registerOrganizerAndImageTools(
  server: McpServer,
  { entryApi, searchApi }: UitdatabankClients,
): void {
  server.registerTool(
    "upload_image",
    {
      title: "Upload image",
      description:
        "Upload a PNG, JPEG or GIF image (at most 21 MB) to UiTdatabank and return its id. " +
        "Pass either url (a public image that publiq downloads) or filePath (an absolute path " +
        "on this computer; only a file the user asked you to upload). Then link the id with " +
        "create_event or create_organizer (imageIds), or update_event (addImages). Uploaded " +
        "images are public and cannot be deleted, only unlinked. Only upload images the user " +
        "has the right to publish.",
      inputSchema: z.object({
        url: webUrlSchema
          .optional()
          .describe("Public http(s) URL of the image. publiq downloads it."),
        filePath: z
          .string()
          .max(4096)
          .optional()
          .describe("Absolute path of an image file on this computer."),
        description: z
          .string()
          .trim()
          .min(1)
          .max(LIMITS.text)
          .describe("What the image shows, in the given language. Used as alt text."),
        copyrightHolder: copyrightHolderSchema.describe(
          "Who holds the copyright, e.g. the photographer. Shown as attribution.",
        ),
        language: languageSchema.default("nl").describe("Language of the description."),
        isAiGenerated: z
          .boolean()
          .optional()
          .describe("Whether the image was made with AI. Leave out when unknown."),
      }),
      annotations: WRITE,
    },
    ({ url, filePath, ...metadata }, { mcpReq: { signal } }) =>
      runTool(async () => {
        if ((url === undefined) === (filePath === undefined)) {
          return errorResult("Pass exactly one of url or filePath.");
        }
        const source: ImageSource = url ? { url } : await readImageFile(filePath ?? "");
        try {
          const uploaded = await entryApi.withSignal(signal).uploadImage(source, metadata);
          return jsonResult({ imageId: uploaded.id, url: uploaded.url });
        } catch (error) {
          if (url && isFailedDownload(error)) {
            return errorResult(`${error.message}\n${FAILED_DOWNLOAD_HINT}`);
          }
          throw error;
        }
      }),
  );

  server.registerTool(
    "create_organizer",
    {
      title: "Create organizer",
      description:
        "Create a new organizer, then pass its id as organizerId to create_event. publiq only " +
        "allows this when the organizer does not exist yet: creating duplicates can get the " +
        "integration blocked. Call search_organizers by website and by name first. The website " +
        "must be unique; if an organizer with that website exists, this tool returns its id " +
        "instead of creating one.",
      inputSchema: z.object({
        mainLanguage: languageSchema.default("nl"),
        name: z.string().trim().min(1).max(LIMITS.name).describe("Name in the main language."),
        website: webUrlSchema.describe("The organizer's own website. Required and unique."),
        description: z
          .string()
          .trim()
          .min(1)
          .max(LIMITS.text)
          .optional()
          .describe("Plain text in the main language."),
        address: addressSchema.optional().describe("Address in the main language."),
        contactPoint: contactPointSchema.optional(),
        imageIds: imageIds
          .optional()
          .describe("Ids from upload_image; the first is the main image."),
      }),
      annotations: WRITE,
    },
    (input, { mcpReq: { signal } }) =>
      runTool(async () => {
        const api = entryApi.withSignal(signal);
        const { mainLanguage, website } = input;
        // publiq rejects a second organizer with the same website. Checking first gives the
        // model the existing id, which is what it has to use anyway.
        const existing = await searchApi.withSignal(signal).searchOrganizers({ website, limit: 1 });
        const match = existing.member[0];
        if (match) {
          return errorResult(
            `An organizer with this website already exists: ${JSON.stringify(summarizeOrganizer(match))}. ` +
              "Use its id as organizerId instead of creating a new organizer.",
          );
        }
        const created = await api.createOrganizer({
          mainLanguage,
          name: { [mainLanguage]: input.name },
          url: website,
          description: input.description ? { [mainLanguage]: input.description } : undefined,
          address: input.address ? { [mainLanguage]: input.address } : undefined,
          contactPoint: input.contactPoint,
          images: input.imageIds?.map((id) => api.imageReference(id)),
        });
        return jsonResult({ id: created.id, url: created.url });
      }),
  );
}
