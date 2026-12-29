import { PrismaClient } from "@prisma/client";

jest.mock("../../lib/prisma", () => ({ prisma: {} }));

import { PrismaGastoRepository } from "./gastoRepository";
import { ExecutarExclusaoComEscopoInput } from "../../@types/gasto/iDeletarGasto";

const inicio = new Date(Date.UTC(2027, 0, 1));
const fim = new Date(Date.UTC(2027, 11, 31));

function setup() {
  const tx = {
    gasto: {
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      update: jest.fn().mockResolvedValue({}),
      create: jest.fn().mockResolvedValue({}),
      aggregate: jest.fn().mockResolvedValue({ _sum: { valor: 100 } }),
    },
    lancamentoBase: {
      aggregate: jest.fn().mockResolvedValue({ _sum: { valorParcela: 25 } }),
    },
    recorrencia: { update: jest.fn().mockResolvedValue({}) },
    faturaCartao: { update: jest.fn().mockResolvedValue({}) },
  };
  const prisma = {
    gasto: { findMany: jest.fn().mockResolvedValue([]) },
    $transaction: jest.fn(async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
  };
  const repo = new PrismaGastoRepository(prisma as unknown as PrismaClient);
  return { tx, prisma, repo };
}

const vazio = (): ExecutarExclusaoComEscopoInput => ({
  idsParaExcluir: [],
  tombstonesParaCriar: [],
  faturasParaRecalcular: [],
});

const tomb = {
  descricao: "Conta de Luz",
  tipo: "despesa" as const,
  naoCompartilhar: false,
  valor: 200,
  competencia: inicio,
  dataVencimento: inicio,
  categoriaId: "cat",
  responsavelId: "ana",
};

describe("PrismaGastoRepository — exclusão com escopo", () => {
  it("lista todos os registros excluídos da série em ordem de competência", async () => {
    const { repo, prisma } = setup();
    prisma.gasto.findMany.mockResolvedValue([{ id: "excluido" }]);
    await expect(repo.listarGastosExcluidosDaSerieRecorrente("s1")).resolves.toEqual([{ id: "excluido" }]);
    expect(prisma.gasto.findMany).toHaveBeenCalledWith({
      where: {
        deletedAt: { not: null },
        origemLancamento: "recorrente",
        OR: [{ recorrenciaPaiId: "s1" }, { recorrenciaId: "s1" }],
      },
      orderBy: { competencia: "asc" },
    });
  });

  it("agrupa competências excluídas únicas e ordenadas, usando vencimento como alternativa", async () => {
    const { repo, prisma } = setup();
    await expect(repo.listarCompetenciasExcluidasPorSeries([])).resolves.toEqual({});
    await expect(repo.listarCompetenciasExcluidasPorSeries([""])).resolves.toEqual({});
    expect(prisma.gasto.findMany).not.toHaveBeenCalled();

    prisma.gasto.findMany.mockResolvedValue([
      { recorrenciaPaiId: "s1", recorrenciaId: null, competencia: new Date(Date.UTC(2027, 3, 1)), dataVencimento: null },
      { recorrenciaPaiId: "s1", recorrenciaId: "r1", competencia: null, dataVencimento: new Date(Date.UTC(2027, 2, 10)) },
      { recorrenciaPaiId: "s1", recorrenciaId: null, competencia: new Date(Date.UTC(2027, 2, 1)), dataVencimento: null },
      { recorrenciaPaiId: "s1", recorrenciaId: null, competencia: null, dataVencimento: null },
      { recorrenciaPaiId: "s1", recorrenciaId: null, competencia: "invalida", dataVencimento: null },
    ]);
    await expect(repo.listarCompetenciasExcluidasPorSeries(["s1", "r1", "s1"])).resolves.toEqual({
      s1: ["2027-03", "2027-04"],
      r1: ["2027-03"],
    });
    expect(prisma.gasto.findMany.mock.calls[0][0].where).toEqual({
      deletedAt: { not: null },
      origemLancamento: "recorrente",
      OR: [{ recorrenciaPaiId: { in: ["s1", "r1"] } }, { recorrenciaId: { in: ["s1", "r1"] } }],
    });
  });

  it("aplica todas as alterações em uma única transação e recalcula cada fatura uma vez", async () => {
    const { repo, prisma, tx } = setup();
    tx.gasto.aggregate
      .mockResolvedValueOnce({ _sum: { valor: 100 } })
      .mockResolvedValueOnce({ _sum: { valor: null } });
    tx.lancamentoBase.aggregate
      .mockResolvedValueOnce({ _sum: { valorParcela: 25 } })
      .mockResolvedValueOnce({ _sum: { valorParcela: null } });

    await expect(repo.executarExclusaoComEscopoTransacional({
      idsParaExcluir: ["raiz"],
      tombstonesParaCriar: [
        tomb,
        {
          ...tomb,
          observacao: "obs",
          cartaoCreditoId: "card",
          recorrenciaPaiId: "novo",
          recorrenciaId: "r1",
          dataInicioRecorrencia: inicio,
          dataFimRecorrencia: fim,
        },
      ],
      promoverRaiz: { antigaRaizId: "raiz", novaRaizId: "novo", dataInicioRecorrencia: inicio, dataFimRecorrencia: fim },
      deslocarRaiz: { raizId: "outro", novaCompetencia: inicio, novaDataVencimento: inicio, novaFaturaCartaoId: null },
      atualizarDataFimSobreviventes: { ids: ["novo"], dataFimRecorrencia: fim },
      atualizarRecorrencia: { id: "r1", dataFim: fim, marcarExcluida: true },
      faturasParaRecalcular: ["f1", "f2", "f1", ""],
    })).resolves.toEqual({ ok: true });

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(tx.gasto.updateMany).toHaveBeenCalledWith({
      where: { recorrenciaPaiId: "raiz" },
      data: { recorrenciaPaiId: "novo" },
    });
    expect(tx.gasto.update).toHaveBeenCalledWith({
      where: { id: "novo" },
      data: { recorrenciaPaiId: "novo", dataInicioRecorrencia: inicio, dataFimRecorrencia: fim },
    });
    expect(tx.gasto.update).toHaveBeenCalledWith({
      where: { id: "outro" },
      data: { competencia: inicio, dataVencimento: inicio, status: "pendente", dataPagamento: null, faturaCartaoId: null },
    });
    expect(tx.gasto.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ["raiz"] } },
      data: { deletedAt: expect.any(Date), status: "cancelado", faturaCartaoId: null },
    });
    expect(tx.gasto.create).toHaveBeenNthCalledWith(1, {
      data: expect.objectContaining({
        status: "cancelado",
        origemLancamento: "recorrente",
        observacao: null,
        cartaoCreditoId: null,
        faturaCartaoId: null,
        recorrenciaPaiId: null,
        recorrenciaId: null,
        dataInicioRecorrencia: null,
        dataFimRecorrencia: null,
        deletedAt: expect.any(Date),
      }),
    });
    expect(tx.gasto.create).toHaveBeenNthCalledWith(2, {
      data: expect.objectContaining({
        observacao: "obs",
        cartaoCreditoId: "card",
        recorrenciaPaiId: "novo",
        recorrenciaId: "r1",
        dataInicioRecorrencia: inicio,
        dataFimRecorrencia: fim,
      }),
    });
    expect(tx.gasto.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ["novo"] } },
      data: { dataFimRecorrencia: fim },
    });
    expect(tx.recorrencia.update).toHaveBeenCalledWith({
      where: { id: "r1" },
      data: { dataFim: fim, deletedAt: expect.any(Date) },
    });
    expect(tx.faturaCartao.update.mock.calls).toEqual([
      [{ where: { id: "f1" }, data: { valorTotal: 125 } }],
      [{ where: { id: "f2" }, data: { valorTotal: 0 } }],
    ]);
    expect(tx.gasto.aggregate).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ faturaCartaoId: "f1", deletedAt: null, status: { not: "cancelado" } }),
    }));
  });

  it("preserva regra ativa ao reduzir sua data final e promove raiz sem alterar datas não informadas", async () => {
    const { repo, tx } = setup();
    await repo.executarExclusaoComEscopoTransacional({
      ...vazio(),
      promoverRaiz: { antigaRaizId: "a", novaRaizId: "b" },
      atualizarDataFimSobreviventes: { ids: [], dataFimRecorrencia: fim },
      atualizarRecorrencia: { id: "r1", dataFim: fim, marcarExcluida: false },
    });
    expect(tx.gasto.update).toHaveBeenCalledWith({ where: { id: "b" }, data: { recorrenciaPaiId: "b" } });
    expect(tx.recorrencia.update).toHaveBeenCalledWith({ where: { id: "r1" }, data: { dataFim: fim } });
    expect(tx.gasto.updateMany).toHaveBeenCalledTimes(1);
    expect(tx.faturaCartao.update).not.toHaveBeenCalled();
  });

  it("não grava nada em uma operação vazia", async () => {
    const { repo, tx } = setup();
    await repo.executarExclusaoComEscopoTransacional(vazio());
    expect(tx.gasto.updateMany).not.toHaveBeenCalled();
    expect(tx.gasto.update).not.toHaveBeenCalled();
    expect(tx.gasto.create).not.toHaveBeenCalled();
    expect(tx.recorrencia.update).not.toHaveBeenCalled();
  });

  it("interrompe a transação quando o recálculo da fatura falha", async () => {
    const { repo, prisma, tx } = setup();
    const erro = new Error("falha na fatura");
    tx.faturaCartao.update.mockRejectedValue(erro);
    await expect(repo.executarExclusaoComEscopoTransacional({
      ...vazio(),
      idsParaExcluir: ["g1"],
      faturasParaRecalcular: ["f1", "f2"],
    })).rejects.toBeDefined();
    await expect(prisma.$transaction.mock.results[0].value).rejects.toBe(erro);
    expect(tx.faturaCartao.update).toHaveBeenCalledTimes(1);
  });

  it("converte falhas de consulta dos registros excluídos", async () => {
    const { repo, prisma } = setup();
    const erro = new Error("banco indisponível");
    prisma.gasto.findMany.mockRejectedValue(erro);
    await expect(repo.listarGastosExcluidosDaSerieRecorrente("s1")).rejects.toBeDefined();
    await expect(repo.listarCompetenciasExcluidasPorSeries(["s1"])).rejects.toBeDefined();
  });
});
