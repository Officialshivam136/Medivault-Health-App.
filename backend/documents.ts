import { BadRequestException } from "@nestjs/common";
import { z } from "zod";
import sharp from "sharp";
import { PDFDocument } from "pdf-lib";
import { scanDocument } from "./scanner.js";

export const attachmentSchema = z
  .object({
    filename: z
      .string()
      .trim()
      .min(1)
      .max(160)
      .regex(/^[^\\/\x00-\x1f]+$/),
    base64: z.base64().max(2796204),
  })
  .strict();
export async function decodeAttachment(
  input: z.infer<typeof attachmentSchema>,
) {
  const bytes = Buffer.from(input.base64, "base64");
  if (!bytes.length || bytes.length > 2097152)
    throw new BadRequestException("Choose a document up to 2 MiB.");
  await scanDocument(bytes);
  try {
    if (bytes.subarray(0, 5).toString() === "%PDF-") {
      const pdf = await PDFDocument.load(bytes, { throwOnInvalidObject: true });
      if (!pdf.getPageCount()) throw Error();
      return { bytes, mime: "application/pdf" };
    }
    const image = sharp(bytes, { limitInputPixels: 24000000, failOn: "error" });
    const meta = await image.metadata();
    if (meta.format !== "png" && meta.format !== "jpeg") throw Error();
    await image.stats();
    return { bytes, mime: "image/" + meta.format };
  } catch {
    throw new BadRequestException("Choose a valid PDF, JPEG or PNG document.");
  }
}
