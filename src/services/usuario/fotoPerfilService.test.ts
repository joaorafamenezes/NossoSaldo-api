import { FotoPerfilService } from "./fotoPerfilService";
import { FotoPerfilRepository } from "../../repositories/usuario/fotoPerfilRepository";
import { PrismaContaConjuntaRepository } from "../../repositories/contaConjunta/contaConjuntaRepository";

function createValidPng512(): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const makeChunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    return Buffer.concat([len, Buffer.from(type, "ascii"), data, Buffer.alloc(4)]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(512, 0);
  ihdr.writeUInt32BE(512, 4);
  return Buffer.concat([
    sig,
    makeChunk("IHDR", ihdr),
    makeChunk("IDAT", Buffer.from([1, 2, 3, 4])),
    makeChunk("IEND", Buffer.alloc(0)),
  ]);
}

describe("FotoPerfilService", () => {
  const makeDeps = () => {
    const fotoRepo = {
      buscarPorUsuarioId: jest.fn(),
      salvarPorUsuarioId: jest.fn(),
      excluirPorUsuarioId: jest.fn(),
    } as unknown as jest.Mocked<FotoPerfilRepository>;

    const ccRepo = {
      listarContaConjuntaPorIds: jest.fn(),
    } as unknown as jest.Mocked<Pick<PrismaContaConjuntaRepository, "listarContaConjuntaPorIds">>;

    return {
      fotoRepo,
      ccRepo,
      service: new FotoPerfilService(fotoRepo, ccRepo),
    };
  };

  it("salva foto valida do proprio usuario", async () => {
    const { fotoRepo, service } = makeDeps();
    const updatedAt = new Date("2026-12-29T12:00:00Z");
    const png = createValidPng512();
    fotoRepo.salvarPorUsuarioId.mockResolvedValue({
      usuarioId: "ana-id",
      mimeType: "image/png",
      tamanho: png.length,
      updatedAt,
    });

    const result = await service.salvarFotoPerfil("ana-id", undefined, png);
    expect(result).toEqual({
      possuiFotoPerfil: true,
      fotoPerfilAtualizadaEm: updatedAt,
      mimeType: "image/png",
      tamanho: png.length,
    });
    expect(fotoRepo.salvarPorUsuarioId).toHaveBeenCalledWith("ana-id", expect.any(Buffer), "image/png", png.length);
  });

  it("recusa com 403 quando tenta alterar foto de outro usuario (BDD-22)", async () => {
    const { fotoRepo, service } = makeDeps();
    await expect(service.salvarFotoPerfil("bruno-id", "ana-id", createValidPng512())).rejects.toMatchObject({
      statusCode: 403,
    });
    expect(fotoRepo.salvarPorUsuarioId).not.toHaveBeenCalled();
  });

  it("exclui foto do proprio usuario de forma idempotente (BDD-13)", async () => {
    const { fotoRepo, service } = makeDeps();
    fotoRepo.excluirPorUsuarioId.mockResolvedValue(undefined);

    const res = await service.excluirFotoPerfil("ana-id");
    expect(res).toEqual({ possuiFotoPerfil: false, fotoPerfilAtualizadaEm: null });
    expect(fotoRepo.excluirPorUsuarioId).toHaveBeenCalledWith("ana-id");
  });

  it("recusa com 403 quando tenta excluir foto de outro usuario (BDD-22)", async () => {
    const { fotoRepo, service } = makeDeps();
    await expect(service.excluirFotoPerfil("eva-admin-id", "ana-id")).rejects.toMatchObject({
      statusCode: 403,
    });
    expect(fotoRepo.excluirPorUsuarioId).not.toHaveBeenCalled();
  });

  it("permite o proprio usuario consultar sua foto", async () => {
    const { fotoRepo, ccRepo, service } = makeDeps();
    const dados = createValidPng512();
    const updatedAt = new Date();
    fotoRepo.buscarPorUsuarioId.mockResolvedValue({
      usuarioId: "ana-id",
      dados: new Uint8Array(dados),
      mimeType: "image/png",
      tamanho: dados.length,
      updatedAt,
    });

    const result = await service.obterFotoPerfil("ana-id");
    expect(result.mimeType).toBe("image/png");
    expect(result.dados.equals(dados)).toBe(true);
    expect(ccRepo.listarContaConjuntaPorIds).not.toHaveBeenCalled();
  });

  it("permite parceiro com conta conjunta ativa consultar foto (BDD-20)", async () => {
    const { fotoRepo, ccRepo, service } = makeDeps();
    const dados = createValidPng512();
    ccRepo.listarContaConjuntaPorIds.mockResolvedValue({ id: "cc-1" } as Awaited<ReturnType<PrismaContaConjuntaRepository["listarContaConjuntaPorIds"]>>);
    fotoRepo.buscarPorUsuarioId.mockResolvedValue({
      usuarioId: "ana-id",
      dados: new Uint8Array(dados),
      mimeType: "image/png",
      tamanho: dados.length,
      updatedAt: new Date(),
    });

    const result = await service.obterFotoPerfil("bruno-id", "ana-id");
    expect(result.dados.equals(dados)).toBe(true);
    expect(ccRepo.listarContaConjuntaPorIds).toHaveBeenCalledWith("bruno-id", "ana-id");
  });

  it("recusa com 403 consulta de foto sem vinculo ativo de conta conjunta (BDD-21)", async () => {
    const { fotoRepo, ccRepo, service } = makeDeps();
    ccRepo.listarContaConjuntaPorIds.mockResolvedValue(null);

    await expect(service.obterFotoPerfil("diego-id", "ana-id")).rejects.toMatchObject({
      statusCode: 403,
    });
    expect(fotoRepo.buscarPorUsuarioId).not.toHaveBeenCalled();
  });

  it("retorna 404 quando usuario nao possui foto cadastrada", async () => {
    const { fotoRepo, service } = makeDeps();
    fotoRepo.buscarPorUsuarioId.mockResolvedValue(null);

    await expect(service.obterFotoPerfil("ana-id")).rejects.toMatchObject({
      statusCode: 404,
    });
  });

  it("suporta duas gravacoes concorrentes do mesmo usuario preservando uma imagem completa (BDD-12)", async () => {
    const { fotoRepo, service } = makeDeps();
    let stored: { dados: Buffer; mimeType: string; tamanho: number; updatedAt: Date } | null = null;
    fotoRepo.salvarPorUsuarioId.mockImplementation(async (_uid, dados, mimeType, tamanho) => {
      stored = { dados: Buffer.from(dados), mimeType, tamanho, updatedAt: new Date() };
      return { usuarioId: "ana-id", mimeType, tamanho, updatedAt: stored.updatedAt };
    });
    fotoRepo.buscarPorUsuarioId.mockImplementation(async () => {
      if (!stored) return null;
      return { usuarioId: "ana-id", dados: new Uint8Array(stored.dados), mimeType: stored.mimeType, tamanho: stored.tamanho, updatedAt: stored.updatedAt };
    });

    const fotoB = createValidPng512();
    const fotoC = createValidPng512();
    await Promise.all([
      service.salvarFotoPerfil("ana-id", undefined, fotoB),
      service.salvarFotoPerfil("ana-id", undefined, fotoC),
    ]);

    const fetched = await service.obterFotoPerfil("ana-id");
    expect(fetched.dados.equals(fotoB) || fetched.dados.equals(fotoC)).toBe(true);
  });
});


import {
  MAX_STORED_BYTES,
  MAX_UPLOAD_BYTES,
  parseMultipartFormData,
  validarESanitizarFotoPerfil,
} from "./fotoPerfilValidator";

function createPngWithChunks(width: number, height: number, extraChunks: Array<{ type: string; data: Buffer }> = []): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const makeChunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    return Buffer.concat([len, Buffer.from(type, "ascii"), data, Buffer.alloc(4)]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    sig,
    makeChunk("IHDR", ihdr),
    ...extraChunks.map((c) => makeChunk(c.type, c.data)),
    makeChunk("IDAT", Buffer.from([0x78, 0x9c, 0x03, 0x00, 0x00, 0x00, 0x00, 0x01])),
    makeChunk("IEND", Buffer.alloc(0)),
  ]);
}

function createJpegSample(width: number, height: number, opts?: { withExif?: boolean; withCom?: boolean; padScanBytes?: number }): Buffer {
  const parts: Buffer[] = [Buffer.from([0xff, 0xd8])];
  parts.push(Buffer.from([0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00]));
  if (opts?.withExif) {
    const exifPayload = Buffer.from("Exif\0\0GPSLatitude=-23.5505,GPSLongitude=-46.6333", "ascii");
    const segLen = Buffer.alloc(2);
    segLen.writeUInt16BE(exifPayload.length + 2, 0);
    parts.push(Buffer.from([0xff, 0xe1]), segLen, exifPayload);
  }
  if (opts?.withCom) {
    const comPayload = Buffer.from("camera-comment", "ascii");
    const segLen = Buffer.alloc(2);
    segLen.writeUInt16BE(comPayload.length + 2, 0);
    parts.push(Buffer.from([0xff, 0xfe]), segLen, comPayload);
  }
  const sof0 = Buffer.alloc(13);
  sof0[0] = 0xff;
  sof0[1] = 0xc0;
  sof0.writeUInt16BE(11, 2);
  sof0[4] = 8;
  sof0.writeUInt16BE(height, 5);
  sof0.writeUInt16BE(width, 7);
  sof0[9] = 1;
  sof0[10] = 1;
  sof0[11] = 0x11;
  sof0[12] = 0;
  parts.push(sof0);
  parts.push(Buffer.from([0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00]));
  parts.push(opts?.padScanBytes ? Buffer.alloc(opts.padScanBytes, 0x11) : Buffer.from([0x00, 0x01, 0x02]));
  parts.push(Buffer.from([0xff, 0xd9]));
  return Buffer.concat(parts);
}

function createWebpVp8(width: number, height: number): Buffer {
  const payload = Buffer.alloc(10);
  payload[3] = 0x9d;
  payload[4] = 0x01;
  payload[5] = 0x2a;
  payload.writeUInt16LE(width & 0x3fff, 6);
  payload.writeUInt16LE(height & 0x3fff, 8);
  const chunkHeader = Buffer.alloc(8);
  chunkHeader.write("VP8 ", 0, "ascii");
  chunkHeader.writeUInt32LE(payload.length, 4);
  const riffHeader = Buffer.alloc(12);
  riffHeader.write("RIFF", 0, "ascii");
  riffHeader.writeUInt32LE(4 + chunkHeader.length + payload.length, 4);
  riffHeader.write("WEBP", 8, "ascii");
  return Buffer.concat([riffHeader, chunkHeader, payload]);
}

function createWebpVp8L(width: number, height: number): Buffer {
  const payload = Buffer.alloc(5);
  payload[0] = 0x2f;
  const bits = ((width - 1) & 0x3fff) | (((height - 1) & 0x3fff) << 14);
  payload.writeUInt32LE(bits >>> 0, 1);
  const chunkHeader = Buffer.alloc(8);
  chunkHeader.write("VP8L", 0, "ascii");
  chunkHeader.writeUInt32LE(payload.length, 4);
  const riffHeader = Buffer.alloc(12);
  riffHeader.write("RIFF", 0, "ascii");
  riffHeader.writeUInt32LE(4 + chunkHeader.length + payload.length + 1, 4);
  riffHeader.write("WEBP", 8, "ascii");
  return Buffer.concat([riffHeader, chunkHeader, payload, Buffer.alloc(1)]);
}

function createWebpVp8X(width: number, height: number): Buffer {
  const vp8xPayload = Buffer.alloc(10);
  vp8xPayload[0] = 0x0c;
  const wMinus1 = width - 1;
  const hMinus1 = height - 1;
  vp8xPayload[4] = wMinus1 & 0xff;
  vp8xPayload[5] = (wMinus1 >> 8) & 0xff;
  vp8xPayload[6] = (wMinus1 >> 16) & 0xff;
  vp8xPayload[7] = hMinus1 & 0xff;
  vp8xPayload[8] = (hMinus1 >> 8) & 0xff;
  vp8xPayload[9] = (hMinus1 >> 16) & 0xff;
  const vp8xHeader = Buffer.alloc(8);
  vp8xHeader.write("VP8X", 0, "ascii");
  vp8xHeader.writeUInt32LE(vp8xPayload.length, 4);
  const exifData = Buffer.from("GPS_COORDS_DATA", "ascii");
  const exifHeader = Buffer.alloc(8);
  exifHeader.write("EXIF", 0, "ascii");
  exifHeader.writeUInt32LE(exifData.length, 4);
  const body = Buffer.concat([vp8xHeader, vp8xPayload, exifHeader, exifData, Buffer.alloc(exifData.length % 2)]);
  const riffHeader = Buffer.alloc(12);
  riffHeader.write("RIFF", 0, "ascii");
  riffHeader.writeUInt32LE(4 + body.length, 4);
  riffHeader.write("WEBP", 8, "ascii");
  return Buffer.concat([riffHeader, body]);
}

describe("fotoPerfilValidator (cobertura completa)", () => {
  it("parseMultipartFormData extrai arquivos e campos e rejeita headers invalidos", () => {
    const boundary = "----TestBoundary";
    const file = createPngWithChunks(512, 512);
    const body = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="usuarioId"\r\n\r\nu1\r\n`),
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="foto"; filename="a.png"\r\nContent-Type: image/png\r\n\r\n`),
      file,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);

    const parsed = parseMultipartFormData(body, `multipart/form-data; boundary="${boundary}"`);
    expect(parsed.files).toHaveLength(1);
    expect(parsed.fields.usuarioId).toBe("u1");

    expect(() => parseMultipartFormData(Buffer.from("x"), "multipart/form-data")).toThrow();
    expect(() => parseMultipartFormData(Buffer.from("x"), "multipart/form-data; boundary=abc")).toThrow();
  });

  it("valida PNG, JPEG e WebP 512x512 e remove metadados EXIF/GPS", () => {
    const png = validarESanitizarFotoPerfil(
      createPngWithChunks(512, 512, [
        { type: "eXIf", data: Buffer.from("GPS_LAT=-23.5", "ascii") },
        { type: "tEXt", data: Buffer.from("Comment\0info", "ascii") },
      ]),
    );
    expect(png.mimeType).toBe("image/png");
    expect(png.dados.toString("ascii")).not.toContain("GPS_LAT");

    const jpg = validarESanitizarFotoPerfil(createJpegSample(512, 512, { withExif: true, withCom: true }));
    expect(jpg.mimeType).toBe("image/jpeg");
    expect(jpg.dados.toString("ascii")).not.toContain("GPSLatitude");
    expect(jpg.dados.toString("ascii")).not.toContain("camera-comment");

    const vp8 = validarESanitizarFotoPerfil(createWebpVp8(512, 512));
    expect(vp8.mimeType).toBe("image/webp");

    const vp8l = validarESanitizarFotoPerfil(createWebpVp8L(512, 512));
    expect(vp8l.mimeType).toBe("image/webp");

    const vp8x = validarESanitizarFotoPerfil(createWebpVp8X(512, 512));
    expect(vp8x.mimeType).toBe("image/webp");
    expect(vp8x.dados.toString("ascii")).not.toContain("GPS_COORDS_DATA");
  });

  it("recusa arquivos vazios, maiores que 5MB, formatos invalidos, dimensoes incorretas, >150KB e corrompidos", () => {
    expect(() => validarESanitizarFotoPerfil(Buffer.alloc(0))).toThrow(/vazio/i);

    expect(() => validarESanitizarFotoPerfil(Buffer.alloc(MAX_UPLOAD_BYTES + 1, 0xff))).toThrow(/5 MB/i);

    for (const bad of [
      Buffer.from("texto puro"),
      Buffer.from("<svg></svg>"),
      Buffer.from("GIF89a......"),
      Buffer.from("%PDF-1.4"),
    ]) {
      expect(() => validarESanitizarFotoPerfil(bad)).toThrow(/Formato/i);
    }

    expect(() => validarESanitizarFotoPerfil(createJpegSample(1600, 1200))).toThrow(/512/);
    expect(() => validarESanitizarFotoPerfil(createJpegSample(512, 512, { padScanBytes: MAX_STORED_BYTES + 20 }))).toThrow(/150 KB/i);

    for (const broken of [
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]),
      Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]),
      Buffer.from("RIFF\x10\x00\x00\x00WEBP", "ascii"),
    ]) {
      expect(() => validarESanitizarFotoPerfil(broken)).toThrow(/vazio ou corrompido/i);
    }
  });
});
