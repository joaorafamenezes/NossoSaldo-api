import { NextFunction, Request, Response } from "express";
import createHttpError from "http-errors";
import { Token } from "../../secure/authorization";
import {
  MENSAGEM_CONSULTA_EM_ANDAMENTO,
  controleConcorrenciaIa,
} from "../../services/ia/iaConcorrencia";

export function bloqueioConsultaSimultaneaIa(_req: Request, res: Response, next: NextFunction) {
  const payload = res.locals.payload as Token | undefined;

  if (!payload?.id) {
    return next(createHttpError(401, "Token não fornecido"));
  }

  const usuarioId = payload.id;
  if (!controleConcorrenciaIa.tentarIniciar(usuarioId)) {
    return next(
      createHttpError(409, MENSAGEM_CONSULTA_EM_ANDAMENTO, {
        code: "CONCURRENT_AI_REQUEST",
      }),
    );
  }

  res.locals.iaLockAcquired = true;

  let liberado = false;
  const liberar = () => {
    if (liberado) return;
    liberado = true;
    controleConcorrenciaIa.finalizar(usuarioId);
  };

  res.once("finish", liberar);
  res.once("close", liberar);

  return next();
}
