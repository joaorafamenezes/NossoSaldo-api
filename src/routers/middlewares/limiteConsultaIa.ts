import { NextFunction, Request, Response } from "express";
import createHttpError from "http-errors";
import { Token } from "../../secure/authorization";
import {
  JANELA_CONSULTA_IA_MS,
  LIMITE_CONSULTA_IA,
  MENSAGEM_LIMITE,
  chaveDeConsultaIa,
  tentativas,
} from "../../secure/tentativas";

export function limiteConsultaIa(_req: Request, res: Response, next: NextFunction) {
  const payload = res.locals.payload as Token | undefined;

  if (!payload?.id) {
    return next(createHttpError(401, "Token não fornecido"));
  }

  const chave = chaveDeConsultaIa(payload.id);

  if (tentativas.bloqueado(chave, LIMITE_CONSULTA_IA, JANELA_CONSULTA_IA_MS)) {
    return next(createHttpError(429, MENSAGEM_LIMITE, { code: "TOO_MANY_REQUESTS" }));
  }

  tentativas.registrar(chave, JANELA_CONSULTA_IA_MS);
  return next();
}
