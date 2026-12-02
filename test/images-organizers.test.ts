import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { newEventInput, startHarness, textOf, type Harness } from "./harness.js";

/** The smallest valid PNG: a 1×1 transparent pixel. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);
const PUBLIQ_ORGANIZER = "9a6f0b5e-2c1d-4e8f-a3b7-1d2c3e4f5a6b";
const IMAGE_METADATA = { description: "Het podium", copyrightHolder: "Fotograaf" };

let harness: Harness;
beforeEach(async () => {
  harness = await startHarness();
});
afterEach(async () => {
  await harness.close();
});

let directory: string;
beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), "publiq-mcp-images-"));
});
afterAll(async () => {
  await rm(directory, { recursive: true, force: true });
});

async function uploadFromUrl(url = "https://example.com/podium.jpg"): Promise<string> {
  const { imageId } = await harness.callJson<{ imageId: string }>("upload_image", {
    url,
    ...IMAGE_METADATA,
  });
  return imageId;
}

interface ImageObject {
  id: string;
  contentUrl: string;
  description: string;
  copyrightHolder: string;
  inLanguage: string;
}

async function eventImages(eventId: string) {
  const event = await harness.callJson<{ mediaObject?: ImageObject[]; image?: string }>(
    "get_event",
    { eventId },
  );
  return { ids: event.mediaObject?.map((image) => image.id) ?? [], main: event.image };
}

describe("upload_image", () => {
  it("imports an image from a URL", async () => {
    const imageId = await uploadFromUrl();
    expect(imageId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("uploads a local PNG file as multipart form data", async () => {
    const path = join(directory, "poster.png");
    await writeFile(path, PNG);
    const { imageId } = await harness.callJson<{ imageId: string }>("upload_image", {
      filePath: path,
      ...IMAGE_METADATA,
      language: "en",
      isAiGenerated: false,
    });

    const { id } = await harness.callJson<{ id: string }>(
      "create_event",
      newEventInput({ imageIds: [imageId] }),
    );
    const event = await harness.callJson<{ mediaObject: ImageObject[] }>("get_event", {
      eventId: id,
    });
    expect(event.mediaObject[0]).toMatchObject({
      id: imageId,
      inLanguage: "en",
      copyrightHolder: "Fotograaf",
    });
    expect(event.mediaObject[0]?.contentUrl).toMatch(/\.png$/);
  });

  it.each([
    ["a file that is not an image", "secret.txt", Buffer.from("not an image"), /not a PNG/],
    ["an image name with other content", "fake.png", Buffer.from("-----BEGIN KEY"), /not a PNG/],
  ])("refuses %s", async (_case, name, content, message) => {
    const path = join(directory, name);
    await writeFile(path, content);
    const result = await harness.call("upload_image", { filePath: path, ...IMAGE_METADATA });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(message);
  });

  it.each([
    [{ filePath: "poster.png" }, /not an absolute path/],
    [{ filePath: "/does/not/exist.png" }, /No file at/],
    [{ filePath: "/" }, /is not a file/],
    [{}, /exactly one of url or filePath/],
    [{ url: "https://example.com/a.png", filePath: "/a.png" }, /exactly one of url or filePath/],
    [{ url: "file:///etc/passwd" }, /http or https/],
  ])("refuses %j", async (source, message) => {
    const result = await harness.call("upload_image", { ...source, ...IMAGE_METADATA });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(message);
  });

  it("suggests filePath when publiq cannot download the URL", async () => {
    const result = await harness.call("upload_image", {
      url: "https://images.example.invalid/poster.png",
      ...IMAGE_METADATA,
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("could not be downloaded correctly");
    expect(textOf(result)).toContain("upload it with filePath instead");
  });

  it("requires a copyright holder of at least two characters", async () => {
    const result = await harness.call("upload_image", {
      url: "https://example.com/a.png",
      description: "x",
      copyrightHolder: "J",
    });
    expect(result.isError).toBe(true);
  });
});

describe("images on events", () => {
  it("links images on create, the first one as main image", async () => {
    const first = await uploadFromUrl("https://example.com/one.png");
    const second = await uploadFromUrl("https://example.com/two.png");
    const { id } = await harness.callJson<{ id: string }>(
      "create_event",
      newEventInput({ imageIds: [first, second] }),
    );

    const images = await eventImages(id);
    expect(images.ids).toEqual([first, second]);
    expect(images.main).toContain(first);
  });

  it("adds, promotes and removes images with update_event", async () => {
    const first = await uploadFromUrl();
    const second = await uploadFromUrl();
    const { id } = await harness.callJson<{ id: string }>(
      "create_event",
      newEventInput({ imageIds: [first] }),
    );

    const updated = await harness.callJson<{ updated: string[] }>("update_event", {
      eventId: id,
      addImages: [second],
      mainImageId: second,
      removeImages: [first],
    });
    expect(updated.updated).toEqual([`addImage:${second}`, "mainImage", `removeImage:${first}`]);
    expect(await eventImages(id)).toMatchObject({ ids: [second] });

    await harness.callJson("update_event", { eventId: id, removeImages: [second] });
    expect(await eventImages(id)).toEqual({ ids: [], main: undefined });
  });

  it("refuses contradictory image changes before sending anything", async () => {
    const image = await uploadFromUrl();
    const { id } = await harness.callJson<{ id: string }>("create_event", newEventInput());

    for (const changes of [
      { addImages: [image], removeImages: [image] },
      { mainImageId: image, removeImages: [image] },
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- each call must see the unchanged event.
      const result = await harness.call("update_event", { eventId: id, ...changes });
      expect(result.isError).toBe(true);
    }
    expect(await eventImages(id)).toEqual({ ids: [], main: undefined });
  });

  it("reports an unknown image id from the Entry API", async () => {
    const result = await harness.call(
      "create_event",
      newEventInput({ imageIds: ["00000000-0000-4000-8000-000000000000"] }),
    );
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("/mediaObject/0/@id");
  });
});

describe("organizers", () => {
  it.each([
    [{ website: "https://www.publiq.be" }],
    [{ website: "http://publiq.be/" }],
    [{ name: "publiq" }],
    [{ name: "VZW" }],
  ])("finds an existing organizer with %j", async (search) => {
    const result = await harness.callJson<{ organizers: { id: string; website: string }[] }>(
      "search_organizers",
      search,
    );
    expect(result.organizers).toEqual([
      expect.objectContaining({ id: PUBLIQ_ORGANIZER, website: "https://www.publiq.be" }),
    ]);
  });

  it("does not match the middle of a word, and needs a search term", async () => {
    const none = await harness.callJson<{ totalItems: number }>("search_organizers", {
      name: "ubliq",
    });
    expect(none.totalItems).toBe(0);
    expect((await harness.call("search_organizers", {})).isError).toBe(true);
  });

  it("creates an organizer that is then found and usable on an event", async () => {
    const imageId = await uploadFromUrl();
    const created = await harness.callJson<{ id: string }>("create_organizer", {
      name: "Jeugdhuis De Kelder",
      website: "https://dekelder.example.org",
      description: "Jeugdhuis in het centrum.",
      address: {
        streetAddress: "Kerkstraat 1",
        postalCode: "9000",
        addressLocality: "Gent",
      },
      contactPoint: { email: ["info@dekelder.example.org"] },
      imageIds: [imageId],
    });

    const found = await harness.callJson<{ organizers: { id: string; address: string }[] }>(
      "search_organizers",
      { name: "kelder" },
    );
    expect(found.organizers).toEqual([
      {
        id: created.id,
        name: "Jeugdhuis De Kelder",
        website: "https://dekelder.example.org",
        address: "Kerkstraat 1, 9000 Gent",
      },
    ]);
    expect(harness.mock.organizers.get(created.id)).toMatchObject({
      address: { nl: { addressCountry: "BE" } },
      images: [{ id: imageId }],
    });

    const event = await harness.callJson<{ id: string }>(
      "create_event",
      newEventInput({ organizerId: created.id }),
    );
    const search = await harness.callJson<{ totalItems: number }>("search_events", {
      organizerId: created.id,
      workflowStatus: ["DRAFT"],
    });
    expect(search.totalItems).toBe(1);
    expect(event.id).toBeTruthy();
  });

  it("returns the existing organizer instead of creating a duplicate website", async () => {
    const result = await harness.call("create_organizer", {
      name: "publiq",
      website: "https://publiq.be/",
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain(PUBLIQ_ORGANIZER);
    expect(harness.mock.organizers.all()).toHaveLength(2);
  });

  it("refuses a website that is not http(s)", async () => {
    const result = await harness.call("create_organizer", {
      name: "Test",
      website: "javascript:alert(1)",
    });
    expect(result.isError).toBe(true);
  });
});
