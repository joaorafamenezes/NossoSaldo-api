import { NextFunction, Request, Response } from "express";
import createHttpError from "http-errors";
import { Token } from "../../secure/authorization";
import {
  JANELA_CONSULTA_IA_MS,
  LIMITE_CONSULTA_IA,
} from "../../secure/tentativas";
import { iaConsultaLimiteRepository } from "../../repositories/ia/iaConsultaLimiteRepository";
import { IaConsultaLimiteRepositoryPort } from "../../ports/outbound/iaConsultaLimiteRepositoryPort";

export function formatarMensagemLimiteIa(tentarNovamenteEm: Date | null, agora: Date = new Date()): string {
  if (!tentarNovamenteEm) {
    return "Voce atingiu o limite de 20 consultas por hora ao assistente de IA. Por favor, tente novamente mais tarde.";
  }

  const diffMs = Math.max(0, tentarNovamenteEm.getTime() - agora.getTime());
  const minutos = Math.ceil(diffMs / 60_000);
  const horario = new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    hour: "2-digit",
    minute: "2-digit",
  }).format(tentarNovamenteEm);

  if (minutos <= 1) {
    return `Voce atingiu o limite de 20 consultas por hora ao assistente de IA. Por favor, tente novamente em cerca de 1 minuto (por volta das ${horario}).`;
  }

  return `Voce atingiu o limite de 20 consultas por hora ao assistente de IA. Por favor, tente novamente em ${minutos} minutos (por volta das ${horario}).`;
}

export function criarLimiteConsultaIa(
  repo: IaConsultaLimiteRepositoryPort = iaConsultaLimiteRepository,
  relogio: () => Date = () => new Date(),
) {
  return async function limiteConsultaIaMiddleware(_req: Request, res: Response, next: NextFunction) {
    const payload = res.locals.payload as Token | undefined;

    if (!payload?.id) {
      return next(createHttpError(401, "Token não fornecido"));
    }

    try {
      const agora = relogio();
      const resultado = await repo.consumirConsulta(
        payload.id,
        LIMITE_CONSULTA_IA,
        JANELA_CONSULTA_IA_MS,
        agora,
      );

      if (!resultado.permitido) {
        return next(
          createHttpError(429, formatarMensagemLimiteIa(resultado.tentarNovamenteEm, agora), {
            code: "TOO_MANY_REQUESTS",
          }),
        );
      }

      return next();
    } catch (error) {
      return next(error);
    }
  };
}

export const limiteConsultaIa = criarLimiteConsultaIa();
