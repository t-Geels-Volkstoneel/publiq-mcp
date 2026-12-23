import { open } from "node:fs/promises";
import { basename, isAbsolute } from "node:path";

/** publiq accepts images up to 21 million bytes (POST /images in the Entry API reference). */
const MAX_IMAGE_BYTES = 21_000_000;

/** The first bytes of the three formats publiq accepts: PNG, JPEG and GIF. */
const SIGNATURES = [
  { type: "image/png", bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
  { type: "image/jpeg", bytes: [0xff, 0xd8, 0xff] },
  { type: "image/gif", bytes: [0x47, 0x49, 0x46, 0x38] },
] as const;

/**
 * Reads a local image file for upload.
 *
 * The model chooses the path, so the file is checked before anything leaves this computer: it
 * must be a regular file of at most {@link MAX_IMAGE_BYTES} whose content really is a PNG, JPEG
 * or GIF image. A text file, a key or a document is refused whatever its name, so this tool
 * cannot be used to send arbitrary files to publiq.
 *
 * @throws {Error} With a message for the model when the file cannot be used.
 */
export async function readImageFile(path: string): Promise<{ file: Blob; fileName: string }> {
  if (!isAbsolute(path)) {
    throw new Error(`"${path}" is not an absolute path. Pass the full path of the image file.`);
  }
  const handle = await open(path, "r").catch((error: unknown) => {
    const code = (error as NodeJS.ErrnoException).code;
    throw new Error(
      code === "ENOENT" ? `No file at ${path}.` : `Cannot read ${path} (${code ?? "error"}).`,
    );
  });
  let data: Buffer;
  try {
    const stats = await handle.stat();
    if (!stats.isFile()) throw new Error(`${path} is not a file.`);
    if (stats.size > MAX_IMAGE_BYTES) throw tooLarge(path);
    data = await handle.readFile();
  } finally {
    await handle.close();
  }
  // Checked again: the file may have grown between stat and read.
  if (data.length > MAX_IMAGE_BYTES) throw tooLarge(path);

  const type = SIGNATURES.find(({ bytes }) =>
    bytes.every((byte, index) => data[index] === byte),
  )?.type;
  if (!type) throw new Error(`${path} is not a PNG, JPEG or GIF image.`);
  // Copy into a Uint8Array: Buffer is backed by ArrayBufferLike, which BlobPart rejects.
  return { file: new Blob([new Uint8Array(data)], { type }), fileName: basename(path) };
}

const tooLarge = (path: string) =>
  new Error(`${path} is larger than publiq's limit of ${MAX_IMAGE_BYTES} bytes.`);
