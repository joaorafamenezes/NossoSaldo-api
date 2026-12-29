import { Prisma, PrismaClient } from "@prisma/client";
import { createRepositoryError } from "../../errors/httpError";
import iAtualizarGasto from "../../@types/gasto/iAtualizarGasto";
import { ExecutarExclusaoComEscopoInput } from "../../@types/gasto/iDeletarGasto";
import iCriarGasto from "../../@types/gasto/iCriarGasto";
import { prisma as defaultPrisma } from "../../lib/prisma";
import { GastoRepositoryPort } from "../../ports/outbound/gastoRepositoryPort";

function addMonthsKeepingDay(date: Date, months: number) {
  const result = new Date(date);
  const targetDay = result.getDate();

  result.setDate(1);
  result.setMonth(result.getMonth() + months);

  const lastDayOfTargetMonth = new Date(result.getFullYear(), result.getMonth() + 1, 0).getDate();
  result.setDate(Math.min(targetDay, lastDayOfTargetMonth));

  return result;
}

function calculateInstallmentValues(totalValue: number, installments: number) {
  const totalCents = Math.round(Number(totalValue) * 100);
  const baseInstallmentCents = Math.floor(totalCents / installments);
  const remainderCents = totalCents - baseInstallmentCents * installments;

  return Array.from({ length: installments }, (_, index) => {
    const cents = index === installments - 1 ? baseInstallmentCents + remainderCents : baseInstallmentCents;
    return cents / 100;
  });
}

function getStartOfMonth(date: Date) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
}

function createUtcCalendarDate(year: number, month: number, day: number, endOfDay = false) {
  return new Date(Date.UTC(
    year,
    month - 1,
    day,
    endOfDay ? 23 : 0,
    endOfDay ? 59 : 0,
    endOfDay ? 59 : 0,
    endOfDay ? 999 : 0,
  ));
}

function parseCalendarDateString(value?: string, endOfDay = false) {
  if (!value) {
    return null;
  }

  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);

  if (!match) {
    return null;
  }

  return createUtcCalendarDate(Number(match[1]), Number(match[2]), Number(match[3]), endOfDay);
}

function getDateRangeBounds(de?: string, ate?: string) {
  if (!de || !ate) {
    return null;
  }

  const start = parseCalendarDateString(de);
  const end = parseCalendarDateString(ate, true);

  if (!start || !end || Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return null;
  }

  return { start, end };
}

async function refreshLancamentosBase(transaction: Prisma.TransactionClient, gasto: any) {
  const numeroParcelas = gasto.numeroParcelas ?? 1;
  const dataVencimento = gasto.dataVencimento ? new Date(gasto.dataVencimento) : null;

  if (!dataVencimento || Number.isNaN(dataVencimento.getTime())) {
    throw new Error("Data de vencimento obrigatoria para lancamentos parcelados.");
  }

  const atuais = await transaction.lancamentoBase.findMany({
    where: { gastoId: gasto.id },
    select: {
      numeroParcela: true,
      dataPagamentoParcela: true,
      faturaCartaoId: true,
    },
  });
  const atuaisPorParcela = new Map(atuais.map((item) => [item.numeroParcela, item]));
  const valoresParcelas = calculateInstallmentValues(Number(gasto.valor), numeroParcelas);

  await transaction.lancamentoBase.deleteMany({ where: { gastoId: gasto.id } });

  await transaction.lancamentoBase.createMany({
    data: Array.from({ length: numeroParcelas }, (_, index) => {
      const numeroParcela = index + 1;
      const dataParcela = addMonthsKeepingDay(dataVencimento, index);
      const registroAtual = atuaisPorParcela.get(numeroParcela);

      return {
        gastoId: gasto.id,
        descricao: `${gasto.descricao} - parcela ${numeroParcela}/${numeroParcelas}`,
        valorParcela: valoresParcelas[index],
        numeroParcela,
        dataVencimentoParcela: dataParcela,
        dataPagamentoParcela: registroAtual?.dataPagamentoParcela ?? gasto.dataPagamento ?? null,
        status: gasto.status,
        competencia: dataParcela,
        observacao: gasto.observacao ?? null,
        faturaCartaoId: gasto.cartaoCreditoId ? (registroAtual?.faturaCartaoId ?? null) : null,
      };
    }),
  });
}

async function listarUsuariosCompartilhados(prisma: PrismaClient | Prisma.TransactionClient, responsavelId: string) {
  const contasConjuntas = await prisma.contaConjunta.findMany({
    where: {
      deletedAt: null,
      OR: [{ usuario1Id: responsavelId }, { usuario2Id: responsavelId }],
    },
    select: {
      usuario1Id: true,
      usuario2Id: true,
    },
  });

  return Array.from(new Set(
    contasConjuntas.map((conta) => (conta.usuario1Id === responsavelId ? conta.usuario2Id : conta.usuario1Id)),
  ));
}

export class PrismaGastoRepository implements GastoRepositoryPort {
  constructor(private readonly prisma: PrismaClient = defaultPrisma) {}

  async criarGastoUsuarioLogado(gasto: iCriarGasto) {
    try {
      const criado = await this.prisma.$transaction(async (transaction) => {
        const gastoCriado = await transaction.gasto.create({
          data: {
            descricao: gasto.descricao,
            tipo: gasto.tipo,
            status: gasto.status,
            origemLancamento: gasto.origemLancamento,
            numeroParcelas: gasto.numeroParcelas ?? 1,
            naoCompartilhar: gasto.naoCompartilhar ?? false,
            valor: gasto.valor,
            competencia: gasto.competencia ?? null,
            dataVencimento: gasto.dataVencimento ?? null,
            dataPagamento: gasto.dataPagamento ?? (gasto.status === 'pago' ? (gasto.dataVencimento ?? new Date()) : null),
            observacao: gasto.observacao ?? null,
            categoriaId: gasto.categoriaId,
            responsavelId: gasto.responsavelId,
            cartaoCreditoId: gasto.cartaoCreditoId || null,
            faturaCartaoId: gasto.faturaCartaoId || null,
            recorrenciaId: gasto.recorrenciaId || null,
            recorrenciaPaiId: gasto.recorrenciaPaiId || null,
            dataInicioRecorrencia: gasto.dataInicioRecorrencia ?? null,
            dataFimRecorrencia: gasto.dataFimRecorrencia ?? null,
          },
        });

        const gastoFinal = gasto.origemLancamento === "recorrente" && !gasto.recorrenciaPaiId && !gasto.recorrenciaId
          ? await transaction.gasto.update({
              where: { id: gastoCriado.id },
              data: {
                recorrenciaPaiId: gastoCriado.id,
                dataInicioRecorrencia: gastoCriado.dataInicioRecorrencia ?? gastoCriado.dataVencimento ?? gastoCriado.competencia,
              },
            })
          : gastoCriado;

        if (gasto.origemLancamento === "parcelado") {
          await refreshLancamentosBase(transaction, gastoFinal);
        }

        return gastoFinal;
      });

      return await this.prisma.gasto.findFirst({ where: { id: criado.id } });
    } catch (error) {
      throw createRepositoryError(error, "Nao foi possivel criar o gasto.");
    }
  }

  async listarGastosPorResponsavelId(
    responsavelId: string,
    filtros?: { competencia?: string; de?: string; ate?: string },
  ) {
    try {
      const usuariosCompartilhadosIds = await listarUsuariosCompartilhados(this.prisma, responsavelId);
      const dateRange = getDateRangeBounds(filtros?.de, filtros?.ate);
      const gastos = await this.prisma.gasto.findMany({
        where: {
          deletedAt: null,
          ...(dateRange
            ? {
              AND: [
                {
                  OR: [
                    {
                      dataVencimento: {
                        gte: dateRange.start,
                        lte: dateRange.end,
                      },
                    },
                    {
                      lancamentosBase: {
                        some: {
                          dataVencimentoParcela: {
                            gte: dateRange.start,
                            lte: dateRange.end,
                          },
                        },
                      },
                    },
                    {
                      origemLancamento: "recorrente",
                      AND: [
                        {
                          OR: [
                            { dataInicioRecorrencia: null },
                            { dataInicioRecorrencia: { lte: dateRange.end } },
                            { dataVencimento: { lte: dateRange.end } },
                            { competencia: { lte: dateRange.end } },
                          ],
                        },
                        {
                          OR: [
                            { dataFimRecorrencia: null },
                            { dataFimRecorrencia: { gte: dateRange.start } },
                          ],
                        },
                      ],
                    },
                  ],
                },
              ],
            }
            : {}),
          OR: [
            { responsavelId },
            ...(usuariosCompartilhadosIds.length > 0
              ? [{ responsavelId: { in: usuariosCompartilhadosIds }, naoCompartilhar: false }]
              : []),
          ],
        },
        include: {
          categoria: { select: { descricao: true } },
          responsavel: { select: { nome: true } },
          faturaCartao: { select: { competencia: true, status: true } },
          cartaoCredito: {
            include: {
              usuario: {
                select: {
                  nome: true,
                  email: true,
                },
              },
            },
          },
          lancamentosBase: {
            include: {
              faturaCartao: {
                select: {
                  competencia: true,
                  status: true,
                },
              },
            },
            orderBy: { numeroParcela: "asc" },
          },
        },
        orderBy: { createdAt: "desc" },
      });

      const gastosFiltrados = gastos.filter((gasto) => {
        if (!dateRange) return true;
        const isChildRecorrente = Boolean(gasto.recorrenciaPaiId && gasto.recorrenciaPaiId !== gasto.id);
        if (isChildRecorrente) {
          if (!gasto.dataVencimento) return false;
          const venc = new Date(gasto.dataVencimento);
          return venc >= dateRange.start && venc <= dateRange.end;
        }
        return true;
      });

      return gastosFiltrados.map((gasto) => ({
        ...gasto,
        valor: Number(gasto.valor),
        responsavelNome: gasto.responsavel.nome,
        faturaCartaoCompetencia: gasto.faturaCartao?.competencia ?? null,
        faturaCartaoStatus: gasto.faturaCartao?.status ?? null,
        cartaoCreditoDescricao: gasto.cartaoCredito?.descricao ?? null,
        cartaoCreditoUsuarioNome: gasto.cartaoCredito?.usuario.nome ?? null,
        cartaoCreditoUsuarioEmail: gasto.cartaoCredito?.usuario.email ?? null,
        categoriaDescricao: gasto.categoria?.descricao ?? null,
        lancamentosBase: gasto.lancamentosBase.map((lancamento) => ({
          ...lancamento,
          valorParcela: Number(lancamento.valorParcela),
          faturaCartaoCompetencia: lancamento.faturaCartao?.competencia ?? null,
          faturaCartaoStatus: lancamento.faturaCartao?.status ?? null,
        })),
      }));
    } catch (error) {
      throw createRepositoryError(error, "Nao foi possivel listar os gastos.");
    }
  }

  async buscarTotalGastoMesAtualPorResponsavelId(responsavelId: string, inicioMes: Date, fimMes: Date) {
    try {
      const resultado = await this.prisma.gasto.aggregate({
        _sum: { valor: true },
        where: {
          responsavelId,
          deletedAt: null,
          tipo: "despesa",
          status: { not: "cancelado" },
          competencia: { gte: inicioMes, lt: fimMes },
        },
      });

      return Number(resultado._sum.valor ?? 0);
    } catch (error) {
      throw createRepositoryError(error, "Nao foi possivel calcular o total gasto no mes atual.");
    }
  }

  async listarModelosRecorrentesAtivosPorResponsaveis(responsaveisIds: string[], inicioMes: Date, fimMes: Date) {
    try {
      if (responsaveisIds.length === 0) {
        return [];
      }

      const modelos = await this.prisma.gasto.findMany({
        where: {
          deletedAt: null,
          origemLancamento: "recorrente",
          dataVencimento: { not: null },
          responsavelId: { in: responsaveisIds },
          AND: [
            {
              OR: [
                { dataInicioRecorrencia: null },
                { dataInicioRecorrencia: { lt: fimMes } },
              ],
            },
            {
              OR: [
                { dataFimRecorrencia: null },
                { dataFimRecorrencia: { gte: inicioMes } },
              ],
            },
          ],
        },
      });

      return modelos.filter((modelo) => modelo.recorrenciaPaiId === null || modelo.recorrenciaPaiId === modelo.id);
    } catch (error) {
      throw createRepositoryError(error, "Nao foi possivel listar os modelos de gastos recorrentes.");
    }
  }

  async buscarGastoGeradoPorRecorrencia(recorrenciaPaiId: string, inicioMes: Date, fimMes: Date) {
    try {
      return await this.prisma.gasto.findFirst({
        where: {
          competencia: { gte: inicioMes, lt: fimMes },
          OR: [
            { recorrenciaPaiId },
            { recorrenciaId: recorrenciaPaiId },
          ],
        },
      });
    } catch (error) {
      throw createRepositoryError(error, "Nao foi possivel buscar o gasto recorrente gerado.");
    }
  }

  async listarGastosDaSerieRecorrente(recorrenciaPaiId: string) {
    try {
      return await this.prisma.gasto.findMany({
        where: {
          deletedAt: null,
          origemLancamento: "recorrente",
          OR: [
            { recorrenciaPaiId },
            { recorrenciaId: recorrenciaPaiId },
          ],
        },
        orderBy: { competencia: "asc" },
      });
    } catch (error) {
      throw createRepositoryError(error, "Nao foi possivel listar os gastos da serie recorrente.");
    }
  }

  calcularDataVencimentoRecorrente(dataVencimentoOriginal: Date, competencia: Date) {
    const diaVencimento = dataVencimentoOriginal.getUTCDate();
    const ultimoDiaMes = new Date(Date.UTC(competencia.getUTCFullYear(), competencia.getUTCMonth() + 1, 0)).getUTCDate();

    return new Date(Date.UTC(
      competencia.getUTCFullYear(),
      competencia.getUTCMonth(),
      Math.min(diaVencimento, ultimoDiaMes),
    ));
  }

  normalizarCompetenciaMes(date: Date) {
    return getStartOfMonth(date);
  }

  async buscarGastoPorId(id: string) {
    try {
      const gasto = await this.prisma.gasto.findFirst({
        where: { id, deletedAt: null },
        include: {
          cartaoCredito: {
            include: {
              usuario: {
                select: { id: true, nome: true, email: true },
              },
            },
          },
          faturaCartao: true,
          lancamentosBase: {
            include: {
              faturaCartao: {
                select: {
                  competencia: true,
                  status: true,
                },
              },
            },
            orderBy: { numeroParcela: "asc" },
          },
        },
      });

      return gasto
        ? {
            ...gasto,
            valor: Number(gasto.valor),
            lancamentosBase: gasto.lancamentosBase.map((lancamento) => ({
              ...lancamento,
              valorParcela: Number(lancamento.valorParcela),
              faturaCartaoCompetencia: lancamento.faturaCartao?.competencia ?? null,
              faturaCartaoStatus: lancamento.faturaCartao?.status ?? null,
            })),
          }
        : null;
    } catch (error) {
      throw createRepositoryError(error, "Nao foi possivel buscar o gasto.");
    }
  }

  async pagarGasto(id: string, dataPagamento: Date) {
    try {
      return await this.prisma.gasto.update({
        where: { id },
        data: {
          dataPagamento,
          status: "pago",
        },
      });
    } catch (error) {
      throw createRepositoryError(error, "Nao foi possivel pagar o gasto.");
    }
  }

  async reabrirGasto(id: string) {
    try {
      return await this.prisma.$transaction(async (transaction) => {
        const gastoReaberto = await transaction.gasto.update({
          where: { id },
          data: {
            dataPagamento: null,
            status: "pendente",
          },
        });

        if (gastoReaberto.origemLancamento === "parcelado") {
          await transaction.lancamentoBase.updateMany({
            where: { gastoId: id },
            data: {
              dataPagamentoParcela: null,
              status: "pendente",
            },
          });
        }

        return gastoReaberto;
      });
    } catch (error) {
      throw createRepositoryError(error, "Nao foi possivel reabrir o gasto.");
    }
  }

  async buscarLancamentoBasePorId(id: string) {
    try {
      const lancamento = await this.prisma.lancamentoBase.findUnique({
        where: { id },
        include: {
          gasto: {
            select: {
              responsavelId: true,
              deletedAt: true,
            },
          },
        },
      });

      if (!lancamento || lancamento.gasto.deletedAt) {
        return null;
      }

      return {
        ...lancamento,
        valorParcela: Number(lancamento.valorParcela),
        responsavelId: lancamento.gasto.responsavelId,
      };
    } catch (error) {
      throw createRepositoryError(error, "Nao foi possivel buscar a parcela.");
    }
  }

  async listarLancamentosBasePorGastoId(gastoId: string) {
    try {
      const lancamentos = await this.prisma.lancamentoBase.findMany({
        where: { gastoId },
        orderBy: { numeroParcela: "asc" },
      });

      return lancamentos.map((lancamento) => ({
        ...lancamento,
        valorParcela: Number(lancamento.valorParcela),
      }));
    } catch (error) {
      throw createRepositoryError(error, "Nao foi possivel listar as parcelas do gasto.");
    }
  }

  async vincularLancamentoBaseAFatura(lancamentoBaseId: string, faturaCartaoId: string | null) {
    try {
      await this.prisma.lancamentoBase.update({
        where: { id: lancamentoBaseId },
        data: { faturaCartaoId },
      });
    } catch (error) {
      throw createRepositoryError(error, "Nao foi possivel vincular a parcela a fatura do cartao.");
    }
  }

  async desvincularFaturasDeTodasParcelas(gastoId: string) {
    try {
      await this.prisma.lancamentoBase.updateMany({
        where: { gastoId },
        data: { faturaCartaoId: null },
      });
    } catch (error) {
      throw createRepositoryError(error, "Nao foi possivel desvincular as faturas das parcelas.");
    }
  }

  async pagarLancamentoBase(id: string, dataPagamento: Date) {
    try {
      await this.prisma.lancamentoBase.update({
        where: { id },
        data: {
          dataPagamentoParcela: dataPagamento,
          status: "pago",
        },
      });

      return await this.buscarLancamentoBasePorId(id);
    } catch (error) {
      throw createRepositoryError(error, "Nao foi possivel pagar a parcela.");
    }
  }

  async reabrirLancamentoBase(id: string) {
    try {
      await this.prisma.lancamentoBase.update({
        where: { id },
        data: {
          dataPagamentoParcela: null,
          status: "pendente",
        },
      });

      return await this.buscarLancamentoBasePorId(id);
    } catch (error) {
      throw createRepositoryError(error, "Nao foi possivel reabrir a parcela.");
    }
  }

  async atualizarGasto(id: string, data: iAtualizarGasto) {
    try {
      return await this.prisma.$transaction(async (transaction) => {
        const gastoAtualizado = await transaction.gasto.update({
          where: { id },
          data,
        });

        if (gastoAtualizado.origemLancamento === "parcelado") {
          await refreshLancamentosBase(transaction, gastoAtualizado);
        } else {
          await transaction.lancamentoBase.deleteMany({ where: { gastoId: id } });
        }

        return gastoAtualizado;
      });
    } catch (error) {
      throw createRepositoryError(error, "Nao foi possivel atualizar o gasto.");
    }
  }


  async listarGastosExcluidosDaSerieRecorrente(recorrenciaPaiId: string) {
    try {
      return await this.prisma.gasto.findMany({
        where: {
          deletedAt: { not: null },
          origemLancamento: "recorrente",
          OR: [
            { recorrenciaPaiId },
            { recorrenciaId: recorrenciaPaiId },
          ],
        },
        orderBy: { competencia: "asc" },
      });
    } catch (error) {
      throw createRepositoryError(error, "Nao foi possivel listar os gastos excluidos da serie recorrente.");
    }
  }

  async listarCompetenciasExcluidasPorSeries(seriesIds: string[]): Promise<Record<string, string[]>> {
    try {
      const uniqueIds = Array.from(new Set(seriesIds.filter(Boolean)));
      if (uniqueIds.length === 0) {
        return {};
      }

      const excluidos = await this.prisma.gasto.findMany({
        where: {
          deletedAt: { not: null },
          origemLancamento: "recorrente",
          OR: [
            { recorrenciaPaiId: { in: uniqueIds } },
            { recorrenciaId: { in: uniqueIds } },
          ],
        },
        select: {
          recorrenciaPaiId: true,
          recorrenciaId: true,
          competencia: true,
          dataVencimento: true,
        },
      });

      const mapa = new Map<string, Set<string>>();
      for (const item of excluidos) {
        const refDate = item.competencia ?? item.dataVencimento;
        if (!refDate) continue;
        const d = new Date(refDate);
        if (Number.isNaN(d.getTime())) continue;
        const mesKey = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;

        for (const keyId of [item.recorrenciaPaiId, item.recorrenciaId]) {
          if (!keyId) continue;
          if (!mapa.has(keyId)) mapa.set(keyId, new Set<string>());
          mapa.get(keyId)!.add(mesKey);
        }
      }

      const result: Record<string, string[]> = {};
      for (const [k, set] of mapa.entries()) {
        result[k] = Array.from(set).sort();
      }
      return result;
    } catch (error) {
      throw createRepositoryError(error, "Nao foi possivel listar competencias excluidas das series.");
    }
  }

  async executarExclusaoComEscopoTransacional(input: ExecutarExclusaoComEscopoInput) {
    try {
      const now = new Date();
      return await this.prisma.$transaction(async (tx) => {
        if (input.promoverRaiz) {
          const { antigaRaizId, novaRaizId, dataInicioRecorrencia, dataFimRecorrencia } = input.promoverRaiz;
          await tx.gasto.updateMany({
            where: { recorrenciaPaiId: antigaRaizId },
            data: { recorrenciaPaiId: novaRaizId },
          });
          await tx.gasto.update({
            where: { id: novaRaizId },
            data: {
              recorrenciaPaiId: novaRaizId,
              ...(dataInicioRecorrencia !== undefined ? { dataInicioRecorrencia } : {}),
              ...(dataFimRecorrencia !== undefined ? { dataFimRecorrencia } : {}),
            },
          });
        }

        if (input.deslocarRaiz) {
          const { raizId, novaCompetencia, novaDataVencimento, novaFaturaCartaoId } = input.deslocarRaiz;
          await tx.gasto.update({
            where: { id: raizId },
            data: {
              competencia: novaCompetencia,
              dataVencimento: novaDataVencimento,
              status: "pendente",
              dataPagamento: null,
              faturaCartaoId: novaFaturaCartaoId,
            },
          });
        }

        if (input.idsParaExcluir.length > 0) {
          await tx.gasto.updateMany({
            where: { id: { in: input.idsParaExcluir } },
            data: {
              deletedAt: now,
              status: "cancelado",
              faturaCartaoId: null,
            },
          });
        }

        for (const tomb of input.tombstonesParaCriar) {
          await tx.gasto.create({
            data: {
              descricao: tomb.descricao,
              tipo: tomb.tipo,
              status: "cancelado",
              origemLancamento: "recorrente",
              numeroParcelas: 1,
              naoCompartilhar: tomb.naoCompartilhar,
              valor: tomb.valor,
              competencia: tomb.competencia,
              dataVencimento: tomb.dataVencimento,
              dataPagamento: null,
              observacao: tomb.observacao ?? null,
              categoriaId: tomb.categoriaId,
              responsavelId: tomb.responsavelId,
              cartaoCreditoId: tomb.cartaoCreditoId ?? null,
              faturaCartaoId: null,
              recorrenciaPaiId: tomb.recorrenciaPaiId ?? null,
              recorrenciaId: tomb.recorrenciaId ?? null,
              dataInicioRecorrencia: tomb.dataInicioRecorrencia ?? null,
              dataFimRecorrencia: tomb.dataFimRecorrencia ?? null,
              deletedAt: now,
            },
          });
        }

        if (input.atualizarDataFimSobreviventes && input.atualizarDataFimSobreviventes.ids.length > 0) {
          await tx.gasto.updateMany({
            where: { id: { in: input.atualizarDataFimSobreviventes.ids } },
            data: {
              dataFimRecorrencia: input.atualizarDataFimSobreviventes.dataFimRecorrencia,
            },
          });
        }

        if (input.atualizarRecorrencia) {
          const { id, dataFim, marcarExcluida } = input.atualizarRecorrencia;
          await tx.recorrencia.update({
            where: { id },
            data: {
              dataFim,
              ...(marcarExcluida ? { deletedAt: now } : {}),
            },
          });
        }

        const faturasUnicas = Array.from(new Set(input.faturasParaRecalcular.filter(Boolean)));
        for (const faturaCartaoId of faturasUnicas) {
          const [gastosAgg, lancamentosAgg] = await Promise.all([
            tx.gasto.aggregate({
              _sum: { valor: true },
              where: {
                faturaCartaoId,
                deletedAt: null,
                tipo: "despesa",
                status: { not: "cancelado" },
                origemLancamento: { not: "parcelado" },
              },
            }),
            tx.lancamentoBase.aggregate({
              _sum: { valorParcela: true },
              where: {
                faturaCartaoId,
                gasto: {
                  deletedAt: null,
                  tipo: "despesa",
                  status: { not: "cancelado" },
                },
              },
            }),
          ]);

          const total = Number(gastosAgg._sum.valor ?? 0) + Number(lancamentosAgg._sum.valorParcela ?? 0);
          await tx.faturaCartao.update({
            where: { id: faturaCartaoId },
            data: { valorTotal: total },
          });
        }

        return { ok: true };
      });
    } catch (error) {
      throw createRepositoryError(error, "Nao foi possivel excluir o gasto recorrente.");
    }
  }

  async deletarGasto(id: string) {
    try {
      return await this.prisma.gasto.update({
        where: { id },
        data: {
          deletedAt: new Date(),
          status: "cancelado",
        },
      });
    } catch (error) {
      throw createRepositoryError(error, "Nao foi possivel excluir o gasto.");
    }
  }
}

export const gastoRepository = new PrismaGastoRepository();
