import { Request, Response } from "express";
import { FotoPerfilController } from "./fotoPerfilController";
import { FotoPerfilService } from "../../services/usuario/fotoPerfilService";

function makeRes(userId?: string) {
  const headers: Record<string, string> = {};
  const res = {
    locals: userId ? { payload: { id: userId, perfil: "USUARIO" } } : {},
    status: jest.fn().mockReturnThis(),
    json: jest.fn().mockReturnThis(),
    send: jest.fn().mockReturnThis(),
    setHeader: jest.fn((k: string, v: string) => {
      headers[k] = v;
    }),
    _headers: headers,
  };
  return res as unknown as Response & { _headers: Record<string, string> };
}

function buildMultipart(boundary: string, parts: Array<{ name: string; filename?: string; data: Buffer | string }>): Buffer {
  const chunks: Buffer[] = [];
  for (const p of parts) {
    chunks.push(Buffer.from(`--${boundary}\r\n`));
    if (p.filename !== undefined) {
      chunks.push(Buffer.from(`Content-Disposition: form-data; name="${p.name}"; filename="${p.filename}"\r\nContent-Type: image/png\r\n\r\n`));
    } else {
      chunks.push(Buffer.from(`Content-Disposition: form-data; name="${p.name}"\r\n\r\n`));
    }
    chunks.push(Buffer.isBuffer(p.data) ? p.data : Buffer.from(p.data, "utf8"));
    chunks.push(Buffer.from("\r\n"));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return Buffer.concat(chunks);
}

describe("FotoPerfilController", () => {
  const makeController = () => {
    const service = {
      salvarFotoPerfil: jest.fn(),
      obterFotoPerfil: jest.fn(),
      excluirFotoPerfil: jest.fn(),
    } as unknown as jest.Mocked<FotoPerfilService>;
    return { service, controller: new FotoPerfilController(service) };
  };

  describe("salvarFotoPerfil", () => {
    it("retorna 401 quando nao ha token no payload", async () => {
      const { controller } = makeController();
      const next = jest.fn();
      await controller.salvarFotoPerfil({ headers: {}, params: {}, query: {} } as unknown as Request, makeRes(), next);
      expect(next).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 401 }));
    });

    it("salva foto enviada via multipart/form-data", async () => {
      const { service, controller } = makeController();
      const res = makeRes("ana-id");
      const next = jest.fn();
      const updatedAt = new Date();
      service.salvarFotoPerfil.mockResolvedValue({ possuiFotoPerfil: true, fotoPerfilAtualizadaEm: updatedAt, mimeType: "image/png", tamanho: 100 });

      const body = buildMultipart("BOUND", [{ name: "foto", filename: "a.png", data: Buffer.from("img-bytes") }]);
      const req = {
        headers: { "content-type": "multipart/form-data; boundary=BOUND" },
        params: {},
        query: {},
        body,
      } as unknown as Request;

      await controller.salvarFotoPerfil(req, res, next);
      expect(service.salvarFotoPerfil).toHaveBeenCalledWith("ana-id", undefined, Buffer.from("img-bytes"));
      expect(res.status).toHaveBeenCalledWith(200);
      expect(next).not.toHaveBeenCalled();
    });

    it("recusa multipart sem arquivos ou com 2 arquivos com 400 (BDD-03)", async () => {
      const { controller } = makeController();
      const nextZero = jest.fn();
      const bodyZero = buildMultipart("BOUND", [{ name: "campo", data: "valor" }]);
      await controller.salvarFotoPerfil(
        { headers: { "content-type": "multipart/form-data; boundary=BOUND" }, params: {}, query: {}, body: bodyZero } as unknown as Request,
        makeRes("ana-id"),
        nextZero,
      );
      expect(nextZero).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 400 }));

      const nextTwo = jest.fn();
      const bodyTwo = buildMultipart("BOUND", [
        { name: "foto", filename: "b.png", data: Buffer.from("b") },
        { name: "foto", filename: "c.png", data: Buffer.from("c") },
      ]);
      await controller.salvarFotoPerfil(
        { headers: { "content-type": "multipart/form-data; boundary=BOUND" }, params: {}, query: {}, body: bodyTwo } as unknown as Request,
        makeRes("ana-id"),
        nextTwo,
      );
      expect(nextTwo).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 400 }));
    });

    it("recusa com 403 quando usuarioId no multipart indica outro usuario (BDD-22)", async () => {
      const { controller } = makeController();
      const next = jest.fn();
      const body = buildMultipart("BOUND", [
        { name: "usuarioId", data: "ana-id" },
        { name: "foto", filename: "a.png", data: Buffer.from("img") },
      ]);
      await controller.salvarFotoPerfil(
        { headers: { "content-type": "multipart/form-data; boundary=BOUND" }, params: {}, query: {}, body } as unknown as Request,
        makeRes("bruno-id"),
        next,
      );
      expect(next).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 403 }));
    });

    it("aceita upload raw image e recusa corpo vazio", async () => {
      const { service, controller } = makeController();
      const res = makeRes("ana-id");
      const next = jest.fn();
      service.salvarFotoPerfil.mockResolvedValue({ possuiFotoPerfil: true, fotoPerfilAtualizadaEm: new Date(), mimeType: "image/jpeg", tamanho: 10 });

      await controller.salvarFotoPerfil(
        { headers: { "content-type": "image/jpeg" }, params: {}, query: {}, body: Buffer.from("raw-jpg") } as unknown as Request,
        res,
        next,
      );
      expect(res.status).toHaveBeenCalledWith(200);

      const nextEmpty = jest.fn();
      await controller.salvarFotoPerfil(
        { headers: { "content-type": "application/json" }, params: {}, query: {}, body: {} } as unknown as Request,
        makeRes("ana-id"),
        nextEmpty,
      );
      expect(nextEmpty).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 400 }));
    });
  });

  describe("obterFotoPerfil", () => {
    it("envia buffer com headers de cache privado e nosniff (BDD-26)", async () => {
      const { service, controller } = makeController();
      const res = makeRes("ana-id");
      const next = jest.fn();
      const dados = Buffer.from([1, 2, 3, 4]);
      service.obterFotoPerfil.mockResolvedValue({ dados, mimeType: "image/webp", tamanho: 4, updatedAt: new Date() });

      await controller.obterFotoPerfil({ params: { id: "ana-id" } } as unknown as Request, res, next);
      expect(res._headers["Content-Type"]).toBe("image/webp");
      expect(res._headers["Cache-Control"]).toContain("private");
      expect(res._headers["Cache-Control"]).toContain("no-store");
      expect(res._headers["X-Content-Type-Options"]).toBe("nosniff");
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.send).toHaveBeenCalledWith(dados);
    });

    it("retorna 401 sem payload", async () => {
      const { controller } = makeController();
      const next = jest.fn();
      await controller.obterFotoPerfil({ params: {} } as unknown as Request, makeRes(), next);
      expect(next).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 401 }));
    });
  });

  describe("excluirFotoPerfil", () => {
    it("exclui foto do usuario autenticado e responde 200", async () => {
      const { service, controller } = makeController();
      const res = makeRes("ana-id");
      const next = jest.fn();
      service.excluirFotoPerfil.mockResolvedValue({ possuiFotoPerfil: false, fotoPerfilAtualizadaEm: null });

      await controller.excluirFotoPerfil({ params: {}, query: {}, body: {} } as unknown as Request, res, next);
      expect(service.excluirFotoPerfil).toHaveBeenCalledWith("ana-id", undefined);
      expect(res.status).toHaveBeenCalledWith(200);
    });

    it("propaga erro 403 quando outro usuario e indicado", async () => {
      const { service, controller } = makeController();
      const next = jest.fn();
      service.excluirFotoPerfil.mockRejectedValue(Object.assign(new Error("Forbidden"), { statusCode: 403 }));

      await controller.excluirFotoPerfil({ params: { id: "ana-id" }, query: {}, body: {} } as unknown as Request, makeRes("bruno-id"), next);
      expect(next).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 403 }));
    });

    it("retorna 401 sem payload", async () => {
      const { controller } = makeController();
      const next = jest.fn();
      await controller.excluirFotoPerfil({ params: {}, query: {}, body: {} } as unknown as Request, makeRes(), next);
      expect(next).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 401 }));
    });
  });
});
