import { PrismaClient } from "@prisma/client";
import { createRepositoryError } from "../../errors/httpError";
import { prisma as defaultPrisma } from "../../lib/prisma";
import {
  IaConsultaLimiteRepositoryPort,
  ResultadoConsumoLimiteIa,
} from "../../ports/outbound/iaConsultaLimiteRepositoryPort";

export class PrismaIaConsultaLimiteRepository implements IaConsultaLimiteRepositoryPort {
  private readonly filasPorUsuario = new Map<string, Promise<unknown>>();

  constructor(private readonly prisma: PrismaClient = defaultPrisma) {}

  private serializarPorUsuario<T>(usuarioId: string, tarefa: () => Promise<T>): Promise<T> {
    const anterior = this.filasPorUsuario.get(usuarioId) ?? Promise.resolve();
    const proxima = anterior.catch(() => undefined).then(tarefa);
    const limpeza = proxima.finally(() => {
      if (this.filasPorUsuario.get(usuarioId) === limpeza) {
        this.filasPorUsuario.delete(usuarioId);
      }
    });
    this.filasPorUsuario.set(usuarioId, limpeza);
    return proxima;
  }

  async consumirConsulta(
    usuarioId: string,
    limite: number,
    janelaMs: number,
    agora: Date = new Date(),
  ): Promise<ResultadoConsumoLimiteIa> {
    return this.serializarPorUsuario(usuarioId, async () => {
      try {
        const corte = new Date(agora.getTime() - janelaMs);

        return await this.prisma.$transaction(async (tx) => {
          await tx.iaConsultaLimite.deleteMany({
            where: {
              usuarioId,
              consultadoEm: { lte: corte },
            },
          });

          const vigentes = await tx.iaConsultaLimite.findMany({
            where: {
              usuarioId,
              consultadoEm: { gt: corte },
            },
            orderBy: { consultadoEm: "asc" },
          });

          if (vigentes.length >= limite) {
            const maisAntiga = vigentes[0];
            const tentarNovamenteEm = maisAntiga
              ? new Date(maisAntiga.consultadoEm.getTime() + janelaMs)
              : new Date(agora.getTime() + janelaMs);

            return {
              permitido: false,
              tentarNovamenteEm,
              totalNaJanela: vigentes.length,
            };
          }

          await tx.iaConsultaLimite.create({
            data: {
              usuarioId,
              consultadoEm: agora,
            },
          });

          return {
            permitido: true,
            tentarNovamenteEm: null,
            totalNaJanela: vigentes.length + 1,
          };
        });
      } catch (error) {
        throw createRepositoryError(error, "Nao foi possivel verificar o limite de consultas da IA.");
      }
    });
  }
}

export const iaConsultaLimiteRepository = new PrismaIaConsultaLimiteRepository();
