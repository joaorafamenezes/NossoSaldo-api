import { NextFunction, Request, Response } from "express";
import createHttpError from "http-errors";
import { StatusCodes } from "http-status-codes";
import { Token } from "../../secure/authorization";
import { sendSuccess } from "../../http/response";
import { fotoPerfilService, FotoPerfilService } from "../../services/usuario/fotoPerfilService";
import { parseMultipartFormData } from "../../services/usuario/fotoPerfilValidator";

function extrairUsuarioAlvo(req: Request, fields?: Record<string, string>): string | undefined {
  const fromParams = typeof req.params.id === "string" && req.params.id.trim() ? req.params.id.trim() : undefined;
  const fromQuery = typeof req.query.usuarioId === "string" && req.query.usuarioId.trim() ? req.query.usuarioId.trim() : undefined;
  const fromFields = fields?.usuarioId && fields.usuarioId.trim() ? fields.usuarioId.trim() : undefined;
  const fromBody =
    req.body && !Buffer.isBuffer(req.body) && typeof req.body === "object" && typeof (req.body as { usuarioId?: unknown }).usuarioId === "string"
      ? (req.body as { usuarioId: string }).usuarioId.trim()
      : undefined;

  return fromParams ?? fromQuery ?? fromFields ?? fromBody;
}

export class FotoPerfilController {
  constructor(private readonly service: FotoPerfilService = fotoPerfilService) {}

  async salvarFotoPerfil(req: Request, res: Response, next: NextFunction) {
    try {
      const payload = res.locals.payload as Token | undefined;
      if (!payload?.id) {
        return next(createHttpError(401, "Token não fornecido"));
      }

      const contentType = req.headers["content-type"] ?? "";
      let fileBuffer: Buffer;
      let fields: Record<string, string> | undefined;

      if (contentType.toLowerCase().includes("multipart/form-data")) {
        if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
          const alvoInicial = extrairUsuarioAlvo(req);
          if (alvoInicial && alvoInicial !== payload.id) {
            return next(createHttpError(403, "Voce nao tem permissao para alterar a foto de outro usuario."));
          }
          return next(createHttpError(400, "Nenhuma imagem foi enviada."));
        }

        const parsed = parseMultipartFormData(req.body, contentType);
        fields = parsed.fields;

        const usuarioAlvo = extrairUsuarioAlvo(req, fields);
        if (usuarioAlvo && usuarioAlvo !== payload.id) {
          return next(createHttpError(403, "Voce nao tem permissao para alterar a foto de outro usuario."));
        }

        if (parsed.files.length === 0) {
          return next(createHttpError(400, "Nenhuma imagem foi enviada."));
        }

        if (parsed.files.length > 1) {
          return next(createHttpError(400, "Envie apenas uma imagem por vez."));
        }

        fileBuffer = parsed.files[0].buffer;
      } else {
        const usuarioAlvo = extrairUsuarioAlvo(req);
        if (usuarioAlvo && usuarioAlvo !== payload.id) {
          return next(createHttpError(403, "Voce nao tem permissao para alterar a foto de outro usuario."));
        }

        if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
          return next(createHttpError(400, "Nenhuma imagem foi enviada."));
        }

        fileBuffer = req.body;
      }

      const usuarioAlvo = extrairUsuarioAlvo(req, fields);
      const resultado = await this.service.salvarFotoPerfil(payload.id, usuarioAlvo, fileBuffer);

      return sendSuccess(res, StatusCodes.OK, { ...resultado, message: "Foto de perfil atualizada com sucesso." });
    } catch (error) {
      return next(error);
    }
  }

  async obterFotoPerfil(req: Request, res: Response, next: NextFunction) {
    try {
      const payload = res.locals.payload as Token | undefined;
      if (!payload?.id) {
        return next(createHttpError(401, "Token não fornecido"));
      }

      const targetId = typeof req.params.id === "string" && req.params.id.trim() ? req.params.id.trim() : undefined;
      const foto = await this.service.obterFotoPerfil(payload.id, targetId);

      res.setHeader("Content-Type", foto.mimeType);
      res.setHeader("Content-Length", String(foto.dados.length));
      res.setHeader("Cache-Control", "private, no-store, max-age=0");
      res.setHeader("Pragma", "no-cache");
      res.setHeader("X-Content-Type-Options", "nosniff");

      return res.status(StatusCodes.OK).send(foto.dados);
    } catch (error) {
      return next(error);
    }
  }

  async excluirFotoPerfil(req: Request, res: Response, next: NextFunction) {
    try {
      const payload = res.locals.payload as Token | undefined;
      if (!payload?.id) {
        return next(createHttpError(401, "Token não fornecido"));
      }

      const usuarioAlvo = extrairUsuarioAlvo(req);
      const resultado = await this.service.excluirFotoPerfil(payload.id, usuarioAlvo);

      return sendSuccess(res, StatusCodes.OK, { ...resultado, message: "Foto de perfil excluida com sucesso." });
    } catch (error) {
      return next(error);
    }
  }
}

export const fotoPerfilController = new FotoPerfilController();
