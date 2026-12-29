import createHttpError from "http-errors";

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB (5.242.880 bytes)
export const MAX_STORED_BYTES = 150 * 1024; // 150 KB (153.600 bytes)
export const TARGET_DIMENSION = 512;

export type AllowedImageMimeType = "image/jpeg" | "image/png" | "image/webp";

export interface ValidatedProfilePhoto {
  dados: Buffer;
  mimeType: AllowedImageMimeType;
  tamanho: number;
  largura: number;
  altura: number;
}

export interface MultipartFilePart {
  fieldName: string;
  fileName: string;
  contentType: string;
  buffer: Buffer;
}

export interface ParsedMultipartData {
  files: MultipartFilePart[];
  fields: Record<string, string>;
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_METADATA_CHUNKS = new Set(["eXIf", "tEXt", "iTXt", "zTXt"]);
const JPEG_SOF_MARKERS = new Set([
  0xc0, 0xc1, 0xc2, 0xc3,
  0xc5, 0xc6, 0xc7,
  0xc9, 0xca, 0xcb,
  0xcd, 0xce, 0xcf,
]);
const JPEG_METADATA_MARKERS = new Set([0xe1, 0xed, 0xfe]); // APP1 (EXIF/XMP), APP13 (IPTC), COM

function extractBoundary(contentType: string): string | null {
  const match = contentType.match(/boundary=(?:"([^"]+)"|([^;s]+))/i);
  return match ? (match[1] ?? match[2] ?? null) : null;
}

export function parseMultipartFormData(body: Buffer, contentType: string): ParsedMultipartData {
  const boundary = extractBoundary(contentType);
  if (!boundary) {
    throw createHttpError(400, "Cabecalho multipart/form-data invalido.");
  }

  const delimiter = Buffer.from(`--${boundary}`);
  const headerSeparator = Buffer.from("\r\n\r\n");
  const files: MultipartFilePart[] = [];
  const fields: Record<string, string> = {};

  let cursor = body.indexOf(delimiter);
  if (cursor === -1) {
    throw createHttpError(400, "Corpo multipart/form-data invalido.");
  }

  while (cursor !== -1) {
    const partStart = cursor + delimiter.length;
    if (body.subarray(partStart, partStart + 2).equals(Buffer.from("--"))) {
      break;
    }

    const nextBoundary = body.indexOf(delimiter, partStart);
    if (nextBoundary === -1) {
      break;
    }

    let rawPartStart = partStart;
    if (body[rawPartStart] === 0x0d && body[rawPartStart + 1] === 0x0a) {
      rawPartStart += 2;
    }

    let rawPartEnd = nextBoundary;
    if (body[rawPartEnd - 2] === 0x0d && body[rawPartEnd - 1] === 0x0a) {
      rawPartEnd -= 2;
    }

    const part = body.subarray(rawPartStart, rawPartEnd);
    const sepIndex = part.indexOf(headerSeparator);
    if (sepIndex !== -1) {
      const headersRaw = part.subarray(0, sepIndex).toString("utf8");
      const contentBuffer = part.subarray(sepIndex + headerSeparator.length);

      const dispositionLine = headersRaw
        .split("\r\n")
        .find((line) => line.toLowerCase().startsWith("content-disposition:"));

      if (dispositionLine) {
        const nameMatch = dispositionLine.match(/name="([^"]+)"/i);
        const filenameMatch = dispositionLine.match(/filename="([^"]*)"/i);
        const fieldName = nameMatch ? nameMatch[1] : "";

        if (filenameMatch) {
          const typeLine = headersRaw
            .split("\r\n")
            .find((line) => line.toLowerCase().startsWith("content-type:"));
          const partContentType = typeLine ? typeLine.split(":").slice(1).join(":").trim() : "application/octet-stream";

          files.push({
            fieldName,
            fileName: filenameMatch[1],
            contentType: partContentType,
            buffer: Buffer.from(contentBuffer),
          });
        } else if (fieldName) {
          fields[fieldName] = contentBuffer.toString("utf8").trim();
        }
      }
    }

    cursor = nextBoundary;
  }

  return { files, fields };
}

function parseAndSanitizePng(buffer: Buffer): { dados: Buffer; largura: number; altura: number } {
  if (buffer.length < 33) {
    throw createHttpError(400, "O arquivo de imagem esta vazio ou corrompido.");
  }

  let offset = 8;
  let largura = 0;
  let altura = 0;
  let hasIhdr = false;
  let hasIdat = false;
  let hasIend = false;
  const keptChunks: Buffer[] = [buffer.subarray(0, 8)];

  while (offset + 12 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.subarray(offset + 4, offset + 8).toString("ascii");
    const chunkTotal = 12 + length;

    if (offset + chunkTotal > buffer.length) {
      throw createHttpError(400, "O arquivo de imagem esta vazio ou corrompido.");
    }

    if (type === "IHDR") {
      if (length !== 13) {
        throw createHttpError(400, "O arquivo de imagem esta vazio ou corrompido.");
      }
      largura = buffer.readUInt32BE(offset + 8);
      altura = buffer.readUInt32BE(offset + 12);
      hasIhdr = true;
    } else if (type === "IDAT") {
      hasIdat = true;
    } else if (type === "IEND") {
      hasIend = true;
    }

    if (!PNG_METADATA_CHUNKS.has(type)) {
      keptChunks.push(buffer.subarray(offset, offset + chunkTotal));
    }

    offset += chunkTotal;
    if (hasIend) {
      break;
    }
  }

  if (!hasIhdr || !hasIdat || !hasIend || largura <= 0 || altura <= 0) {
    throw createHttpError(400, "O arquivo de imagem esta vazio ou corrompido.");
  }

  return {
    dados: Buffer.concat(keptChunks),
    largura,
    altura,
  };
}

function parseAndSanitizeJpeg(buffer: Buffer): { dados: Buffer; largura: number; altura: number } {
  if (buffer.length < 4 || buffer[0] !== 0xff || buffer[1] !== 0xd8) {
    throw createHttpError(400, "O arquivo de imagem esta vazio ou corrompido.");
  }

  let offset = 2;
  let largura = 0;
  let altura = 0;
  let hasSos = false;
  let hasEoi = false;
  const keptSegments: Buffer[] = [buffer.subarray(0, 2)];

  while (offset < buffer.length) {
    if (buffer[offset] !== 0xff) {
      throw createHttpError(400, "O arquivo de imagem esta vazio ou corrompido.");
    }

    while (offset < buffer.length && buffer[offset] === 0xff) {
      offset += 1;
    }

    if (offset >= buffer.length) {
      break;
    }

    const marker = buffer[offset];
    offset += 1;

    if (marker === 0xd9) {
      hasEoi = true;
      keptSegments.push(Buffer.from([0xff, 0xd9]));
      break;
    }

    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      keptSegments.push(Buffer.from([0xff, marker]));
      continue;
    }

    if (offset + 2 > buffer.length) {
      throw createHttpError(400, "O arquivo de imagem esta vazio ou corrompido.");
    }

    const segmentLength = buffer.readUInt16BE(offset);
    if (segmentLength < 2 || offset + segmentLength > buffer.length) {
      throw createHttpError(400, "O arquivo de imagem esta vazio ou corrompido.");
    }

    if (marker === 0xda) {
      hasSos = true;
      const eoiIndex = buffer.lastIndexOf(Buffer.from([0xff, 0xd9]));
      if (eoiIndex === -1 || eoiIndex < offset + segmentLength) {
        throw createHttpError(400, "O arquivo de imagem esta vazio ou corrompido.");
      }
      hasEoi = true;
      keptSegments.push(Buffer.from([0xff, marker]));
      keptSegments.push(buffer.subarray(offset, eoiIndex + 2));
      break;
    }

    if (JPEG_SOF_MARKERS.has(marker)) {
      if (segmentLength < 7) {
        throw createHttpError(400, "O arquivo de imagem esta vazio ou corrompido.");
      }
      altura = buffer.readUInt16BE(offset + 3);
      largura = buffer.readUInt16BE(offset + 5);
    }

    if (!JPEG_METADATA_MARKERS.has(marker)) {
      keptSegments.push(Buffer.from([0xff, marker]));
      keptSegments.push(buffer.subarray(offset, offset + segmentLength));
    }

    offset += segmentLength;
  }

  if (!hasSos || !hasEoi || largura <= 0 || altura <= 0) {
    throw createHttpError(400, "O arquivo de imagem esta vazio ou corrompido.");
  }

  return {
    dados: Buffer.concat(keptSegments),
    largura,
    altura,
  };
}

function parseAndSanitizeWebp(buffer: Buffer): { dados: Buffer; largura: number; altura: number } {
  if (buffer.length < 25) {
    throw createHttpError(400, "O arquivo de imagem esta vazio ou corrompido.");
  }

  const riffSize = buffer.readUInt32LE(4);
  if (riffSize + 8 > buffer.length) {
    throw createHttpError(400, "O arquivo de imagem esta vazio ou corrompido.");
  }

  let offset = 12;
  let largura = 0;
  let altura = 0;
  const keptChunks: Buffer[] = [];
  let removedMetadata = false;

  while (offset + 8 <= riffSize + 8) {
    const chunkId = buffer.subarray(offset, offset + 4).toString("ascii");
    const chunkSize = buffer.readUInt32LE(offset + 4);
    const paddedSize = chunkSize + (chunkSize % 2);
    const chunkEnd = offset + 8 + paddedSize;

    if (offset + 8 + chunkSize > buffer.length) {
      throw createHttpError(400, "O arquivo de imagem esta vazio ou corrompido.");
    }

    const payloadStart = offset + 8;

    if (chunkId === "VP8 " && chunkSize >= 10) {
      if (
        buffer[payloadStart + 3] !== 0x9d ||
        buffer[payloadStart + 4] !== 0x01 ||
        buffer[payloadStart + 5] !== 0x2a
      ) {
        throw createHttpError(400, "O arquivo de imagem esta vazio ou corrompido.");
      }
      largura = buffer.readUInt16LE(payloadStart + 6) & 0x3fff;
      altura = buffer.readUInt16LE(payloadStart + 8) & 0x3fff;
    } else if (chunkId === "VP8L" && chunkSize >= 5) {
      if (buffer[payloadStart] !== 0x2f) {
        throw createHttpError(400, "O arquivo de imagem esta vazio ou corrompido.");
      }
      const bits = buffer.readUInt32LE(payloadStart + 1);
      largura = (bits & 0x3fff) + 1;
      altura = ((bits >> 14) & 0x3fff) + 1;
    } else if (chunkId === "VP8X" && chunkSize >= 10) {
      largura = (buffer[payloadStart + 4] | (buffer[payloadStart + 5] << 8) | (buffer[payloadStart + 6] << 16)) + 1;
      altura = (buffer[payloadStart + 7] | (buffer[payloadStart + 8] << 8) | (buffer[payloadStart + 9] << 16)) + 1;
    }

    if (chunkId === "EXIF" || chunkId === "XMP ") {
      removedMetadata = true;
    } else {
      const chunkSlice = Buffer.from(buffer.subarray(offset, Math.min(chunkEnd, buffer.length)));
      if (chunkId === "VP8X" && chunkSlice.length >= 18) {
        // Clear EXIF (bit 3 = 0x08) and XMP (bit 2 = 0x04) flags
        chunkSlice[8] = chunkSlice[8] & ~0x0c;
      }
      keptChunks.push(chunkSlice);
    }

    offset = chunkEnd;
  }

  if (largura <= 0 || altura <= 0) {
    throw createHttpError(400, "O arquivo de imagem esta vazio ou corrompido.");
  }

  if (!removedMetadata) {
    return { dados: buffer.subarray(0, riffSize + 8), largura, altura };
  }

  const bodyChunks = Buffer.concat(keptChunks);
  const header = Buffer.alloc(12);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(bodyChunks.length + 4, 4);
  header.write("WEBP", 8, "ascii");

  return {
    dados: Buffer.concat([header, bodyChunks]),
    largura,
    altura,
  };
}

function detectImageFormat(buffer: Buffer): AllowedImageMimeType | null {
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
    return "image/png";
  }

  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return "image/jpeg";
  }

  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }

  return null;
}

export function validarESanitizarFotoPerfil(buffer: Buffer): ValidatedProfilePhoto {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw createHttpError(400, "O arquivo de imagem esta vazio ou invalido.");
  }

  if (buffer.length > MAX_UPLOAD_BYTES) {
    throw createHttpError(413, "O tamanho maximo permitido para envio e 5 MB.");
  }

  const mimeType = detectImageFormat(buffer);
  if (!mimeType) {
    throw createHttpError(415, "Formato de imagem nao aceito. Envie apenas JPEG, PNG ou WebP.");
  }

  let parsed: { dados: Buffer; largura: number; altura: number };

  if (mimeType === "image/png") {
    parsed = parseAndSanitizePng(buffer);
  } else if (mimeType === "image/jpeg") {
    parsed = parseAndSanitizeJpeg(buffer);
  } else {
    parsed = parseAndSanitizeWebp(buffer);
  }

  if (parsed.largura !== TARGET_DIMENSION || parsed.altura !== TARGET_DIMENSION) {
    throw createHttpError(
      400,
      `A imagem final deve ter exatamente ${TARGET_DIMENSION} x ${TARGET_DIMENSION} pixels.`,
    );
  }

  if (parsed.dados.length > MAX_STORED_BYTES) {
    throw createHttpError(413, "A imagem final excede o limite maximo de 150 KB.");
  }

  return {
    dados: parsed.dados,
    mimeType,
    tamanho: parsed.dados.length,
    largura: parsed.largura,
    altura: parsed.altura,
  };
}
