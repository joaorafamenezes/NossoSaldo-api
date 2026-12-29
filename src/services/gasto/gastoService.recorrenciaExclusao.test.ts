import { gastoService } from "./gastoService";
import { gastoRepository } from "../../repositories/gasto/gastoRepository";
import { recorrenciaRepository } from "../../repositories/recorrencia/recorrenciaRepository";
import { cartaoCreditoRepository } from "../../repositories/cartaoCredito/cartaoCreditoRepository";
import { faturaCartaoRepository } from "../../repositories/faturaCartao/faturaCartaoRepository";
import { projecaoRecorrenciaService } from "../recorrencia/projecaoRecorrenciaService";

jest.mock("../../repositories/gasto/gastoRepository", () => ({
  gastoRepository: {
    buscarGastoPorId: jest.fn(),
    listarGastosDaSerieRecorrente: jest.fn(),
    listarGastosExcluidosDaSerieRecorrente: jest.fn(),
    listarCompetenciasExcluidasPorSeries: jest.fn(),
    executarExclusaoComEscopoTransacional: jest.fn(),
    calcularDataVencimentoRecorrente: jest.fn((orig: Date, comp: Date) => {
      const dia = orig.getUTCDate();
      const ultimo = new Date(Date.UTC(comp.getUTCFullYear(), comp.getUTCMonth() + 1, 0)).getUTCDate();
      return new Date(Date.UTC(comp.getUTCFullYear(), comp.getUTCMonth(), Math.min(dia, ultimo)));
    }),
    atualizarGasto: jest.fn(),
    criarGastoUsuarioLogado: jest.fn(),
    deletarGasto: jest.fn(),
  },
}));

jest.mock("../../repositories/recorrencia/recorrenciaRepository", () => ({
  recorrenciaRepository: {
    buscarRecorrenciaPorId: jest.fn(),
    deletarRecorrencia: jest.fn(),
    atualizarRecorrencia: jest.fn(),
  },
}));

jest.mock("../../repositories/cartaoCredito/cartaoCreditoRepository", () => ({
  cartaoCreditoRepository: {
    buscarCartaoCreditoPorId: jest.fn(),
  },
}));

jest.mock("../../repositories/faturaCartao/faturaCartaoRepository", () => ({
  faturaCartaoRepository: {
    buscarOuCriarFaturaPorCompetencia: jest.fn(),
    recalcularValorTotal: jest.fn(),
  },
}));

const USER_ANA = "user-ana";
const USER_PARCEIRO = "user-parceiro";
const REC_UUID = "11111111-2222-3333-4444-555555555555";

function makeGasto(overrides: Record<string, any> = {}) {
  const mes = overrides.competencia ?? new Date(Date.UTC(2027, 0, 1));
  return {
    id: overrides.id ?? "gasto-jan",
    descricao: overrides.descricao ?? "Conta de Luz",
    tipo: overrides.tipo ?? "despesa",
    status: overrides.status ?? "pendente",
    origemLancamento: overrides.origemLancamento ?? "recorrente",
    numeroParcelas: 1,
    naoCompartilhar: false,
    valor: overrides.valor ?? 200,
    competencia: mes,
    dataVencimento: overrides.dataVencimento ?? new Date(Date.UTC(mes.getUTCFullYear(), mes.getUTCMonth(), 10)),
    dataPagamento: overrides.dataPagamento ?? null,
    observacao: null,
    categoriaId: "cat-1",
    responsavelId: overrides.responsavelId ?? USER_ANA,
    cartaoCreditoId: overrides.cartaoCreditoId ?? null,
    faturaCartaoId: overrides.faturaCartaoId ?? null,
    recorrenciaPaiId: overrides.recorrenciaPaiId ?? "gasto-jan",
    recorrenciaId: overrides.recorrenciaId ?? null,
    dataInicioRecorrencia: overrides.dataInicioRecorrencia ?? new Date(Date.UTC(2027, 0, 1)),
    dataFimRecorrencia: overrides.dataFimRecorrencia ?? null,
    lancamentosBase: [],
  };
}

describe("gastoService — Exclusao de recorrencia com escopo (CA-01 a CA-16)", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (gastoRepository.listarGastosExcluidosDaSerieRecorrente as jest.Mock).mockResolvedValue([]);
    (gastoRepository.executarExclusaoComEscopoTransacional as jest.Mock).mockResolvedValue({ ok: true });
  });

  describe("obterContextoExclusao", () => {
    it("CA-02 / BDD-02: avalia pagamento do mes selecionado sem herdar pagamento da raiz", async () => {
      const raizJanPaga = makeGasto({
        id: "gasto-jan",
        competencia: new Date(Date.UTC(2027, 0, 1)),
        status: "pago",
        dataPagamento: new Date(Date.UTC(2027, 0, 10)),
      });
      const maiPago = makeGasto({
        id: "gasto-mai",
        competencia: new Date(Date.UTC(2027, 4, 1)),
        status: "pago",
        dataPagamento: new Date(Date.UTC(2027, 4, 10)),
      });

      (gastoRepository.buscarGastoPorId as jest.Mock).mockResolvedValue(raizJanPaga);
      (gastoRepository.listarGastosDaSerieRecorrente as jest.Mock).mockResolvedValue([raizJanPaga, maiPago]);

      const ctx = await gastoService.obterContextoExclusao("gasto-jan", USER_ANA, "2027-03");

      expect(ctx).toEqual({
        isRecorrente: true,
        targetCompetencia: "2027-03",
        mesSelecionadoPago: false,
        isCartaoCredito: false,
        mesesFuturosPagos: [
          {
            competencia: "2027-05",
            valor: 200,
            dataPagamento: new Date(Date.UTC(2027, 4, 10)).toISOString(),
          },
        ],
      });
    });

    it("CA-08: identifica mes selecionado pago e flag de cartao de credito", async () => {
      const marCartaoPago = makeGasto({
        id: "gasto-mar",
        competencia: new Date(Date.UTC(2027, 2, 1)),
        status: "pago",
        cartaoCreditoId: "card-1",
      });
      (gastoRepository.buscarGastoPorId as jest.Mock).mockResolvedValue(marCartaoPago);
      (gastoRepository.listarGastosDaSerieRecorrente as jest.Mock).mockResolvedValue([marCartaoPago]);

      const ctx = await gastoService.obterContextoExclusao("gasto-mar", USER_ANA, "2027-03");
      expect(ctx.mesSelecionadoPago).toBe(true);
      expect(ctx.isCartaoCredito).toBe(true);
    });

    it("CA-14: valida 400 competencia invalida, 403 parceiro e 404 inexistente", async () => {
      await expect(
        gastoService.obterContextoExclusao("gasto-1", USER_ANA, "2027-13"),
      ).rejects.toMatchObject({ statusCode: 400 });

      (gastoRepository.buscarGastoPorId as jest.Mock).mockResolvedValue(null);
      await expect(
        gastoService.obterContextoExclusao("gasto-inexistente", USER_ANA, "2027-03"),
      ).rejects.toMatchObject({ statusCode: 404 });

      (gastoRepository.buscarGastoPorId as jest.Mock).mockResolvedValue(makeGasto({ responsavelId: USER_ANA }));
      await expect(
        gastoService.obterContextoExclusao("gasto-jan", USER_PARCEIRO, "2027-03"),
      ).rejects.toMatchObject({ statusCode: 403 });
    });
  });

  describe("deletarGasto com escopoExclusao — Modelo A (Gasto)", () => {
    it("CA-03 / BDD-04 / BDD-22: THIS_ONLY exclui registro fisico e recalcula somente sua fatura", async () => {
      const jan = makeGasto({ id: "gasto-jan", competencia: new Date(Date.UTC(2027, 0, 1)), faturaCartaoId: "fat-jan" });
      const mar = makeGasto({ id: "gasto-mar", competencia: new Date(Date.UTC(2027, 2, 1)), faturaCartaoId: "fat-mar" });
      const abr = makeGasto({ id: "gasto-abr", competencia: new Date(Date.UTC(2027, 3, 1)), faturaCartaoId: "fat-abr" });

      (gastoRepository.buscarGastoPorId as jest.Mock).mockResolvedValue(mar);
      (gastoRepository.listarGastosDaSerieRecorrente as jest.Mock).mockResolvedValue([jan, mar, abr]);

      await gastoService.deletarGasto("gasto-mar", USER_ANA, {
        escopoExclusao: "THIS_ONLY",
        targetCompetencia: "2027-03",
      });

      expect(gastoRepository.executarExclusaoComEscopoTransacional).toHaveBeenCalledWith(
        expect.objectContaining({
          idsParaExcluir: ["gasto-mar"],
          tombstonesParaCriar: [],
          faturasParaRecalcular: ["fat-mar"],
        }),
      );
    });

    it("CA-02 / CA-03 / BDD-02 / BDD-04: THIS_ONLY em mes projetado sem registro fisico cria tombstone mantendo raiz paga intacta", async () => {
      const raizJanPaga = makeGasto({
        id: "gasto-jan",
        competencia: new Date(Date.UTC(2027, 0, 1)),
        status: "pago",
      });

      (gastoRepository.buscarGastoPorId as jest.Mock).mockResolvedValue(raizJanPaga);
      (gastoRepository.listarGastosDaSerieRecorrente as jest.Mock).mockResolvedValue([raizJanPaga]);

      await gastoService.deletarGasto("gasto-jan", USER_ANA, {
        escopoExclusao: "THIS_ONLY",
        targetCompetencia: "2027-03",
      });

      expect(gastoRepository.executarExclusaoComEscopoTransacional).toHaveBeenCalledWith(
        expect.objectContaining({
          idsParaExcluir: [],
          tombstonesParaCriar: [
            expect.objectContaining({
              recorrenciaPaiId: "gasto-jan",
              competencia: new Date(Date.UTC(2027, 2, 1)),
            }),
          ],
        }),
      );
    });

    it("CA-04 / BDD-05: THIS_ONLY no mes da raiz com filhos existentes promove o primeiro filho a nova raiz", async () => {
      const jan = makeGasto({ id: "gasto-jan", competencia: new Date(Date.UTC(2027, 0, 1)) });
      const fev = makeGasto({ id: "gasto-fev", competencia: new Date(Date.UTC(2027, 1, 1)) });

      (gastoRepository.buscarGastoPorId as jest.Mock).mockResolvedValue(jan);
      (gastoRepository.listarGastosDaSerieRecorrente as jest.Mock).mockResolvedValue([jan, fev]);

      await gastoService.deletarGasto("gasto-jan", USER_ANA, {
        escopoExclusao: "THIS_ONLY",
        targetCompetencia: "2027-01",
      });

      expect(gastoRepository.executarExclusaoComEscopoTransacional).toHaveBeenCalledWith(
        expect.objectContaining({
          idsParaExcluir: ["gasto-jan"],
          promoverRaiz: expect.objectContaining({
            antigaRaizId: "gasto-jan",
            novaRaizId: "gasto-fev",
          }),
        }),
      );
    });

    it("CA-04 / BDD-05: THIS_ONLY no mes da raiz em serie continua sem filhos desloca a raiz para o proximo mes e grava tombstone", async () => {
      const jan = makeGasto({ id: "gasto-jan", competencia: new Date(Date.UTC(2027, 0, 1)) });

      (gastoRepository.buscarGastoPorId as jest.Mock).mockResolvedValue(jan);
      (gastoRepository.listarGastosDaSerieRecorrente as jest.Mock).mockResolvedValue([jan]);

      await gastoService.deletarGasto("gasto-jan", USER_ANA, {
        escopoExclusao: "THIS_ONLY",
        targetCompetencia: "2027-01",
      });

      expect(gastoRepository.executarExclusaoComEscopoTransacional).toHaveBeenCalledWith(
        expect.objectContaining({
          idsParaExcluir: [],
          deslocarRaiz: expect.objectContaining({
            raizId: "gasto-jan",
            novaCompetencia: new Date(Date.UTC(2027, 1, 1)),
          }),
          tombstonesParaCriar: [
            expect.objectContaining({
              recorrenciaPaiId: "gasto-jan",
              competencia: new Date(Date.UTC(2027, 0, 1)),
            }),
          ],
        }),
      );
    });

    it("CA-05 / BDD-06: THIS_AND_FUTURE sem futuros pagos exclui do mes em diante e encerra dataFimRecorrencia no fim do mes anterior", async () => {
      const jan = makeGasto({ id: "gasto-jan", competencia: new Date(Date.UTC(2027, 0, 1)) });
      const fev = makeGasto({ id: "gasto-fev", competencia: new Date(Date.UTC(2027, 1, 1)) });
      const mar = makeGasto({ id: "gasto-mar", competencia: new Date(Date.UTC(2027, 2, 1)) });
      const abr = makeGasto({ id: "gasto-abr", competencia: new Date(Date.UTC(2027, 3, 1)), valor: 150 });

      (gastoRepository.buscarGastoPorId as jest.Mock).mockResolvedValue(mar);
      (gastoRepository.listarGastosDaSerieRecorrente as jest.Mock).mockResolvedValue([jan, fev, mar, abr]);

      await gastoService.deletarGasto("gasto-mar", USER_ANA, {
        escopoExclusao: "THIS_AND_FUTURE",
        targetCompetencia: "2027-03",
      });

      const call = (gastoRepository.executarExclusaoComEscopoTransacional as jest.Mock).mock.calls[0][0];
      expect(call.idsParaExcluir).toEqual(["gasto-mar", "gasto-abr"]);
      expect(call.atualizarDataFimSobreviventes.ids).toEqual(["gasto-jan", "gasto-fev"]);
      expect(call.atualizarDataFimSobreviventes.dataFimRecorrencia.toISOString().startsWith("2027-02-28")).toBe(true);
    });

    it("CA-06 / CA-11 / BDD-08 / BDD-17 / BDD-27: THIS_AND_FUTURE com meses futuros pagos valida escolha, preserva ou exclui e recalcula fatura", async () => {
      const fev = makeGasto({ id: "gasto-fev", competencia: new Date(Date.UTC(2027, 1, 1)) });
      const mar = makeGasto({ id: "gasto-mar", competencia: new Date(Date.UTC(2027, 2, 1)), faturaCartaoId: "fat-mar" });
      const maiPago = makeGasto({
        id: "gasto-mai",
        competencia: new Date(Date.UTC(2027, 4, 1)),
        status: "pago",
        dataPagamento: new Date(Date.UTC(2027, 4, 10)),
        faturaCartaoId: "fat-mai",
      });

      (gastoRepository.buscarGastoPorId as jest.Mock).mockResolvedValue(mar);
      (gastoRepository.listarGastosDaSerieRecorrente as jest.Mock).mockResolvedValue([fev, mar, maiPago]);

      // Sem acao -> 400
      await expect(
        gastoService.deletarGasto("gasto-mar", USER_ANA, {
          escopoExclusao: "THIS_AND_FUTURE",
          targetCompetencia: "2027-03",
        }),
      ).rejects.toMatchObject({ statusCode: 400, code: "FUTUROS_PAGOS_REQUER_ESCOLHA" });

      // PRESERVE -> mantem maiPago
      await gastoService.deletarGasto("gasto-mar", USER_ANA, {
        escopoExclusao: "THIS_AND_FUTURE",
        targetCompetencia: "2027-03",
        acaoMesesFuturosPagos: "PRESERVE",
      });
      expect(gastoRepository.executarExclusaoComEscopoTransacional).toHaveBeenLastCalledWith(
        expect.objectContaining({
          idsParaExcluir: ["gasto-mar"],
          faturasParaRecalcular: ["fat-mar"],
        }),
      );

      // DELETE com lista desatualizada (BDD-26) -> 409
      await expect(
        gastoService.deletarGasto("gasto-mar", USER_ANA, {
          escopoExclusao: "THIS_AND_FUTURE",
          targetCompetencia: "2027-03",
          acaoMesesFuturosPagos: "DELETE",
          mesesFuturosPagosConfirmados: ["2027-04"],
        }),
      ).rejects.toMatchObject({ statusCode: 409, code: "FUTUROS_PAGOS_DESATUALIZADOS" });

      // DELETE com lista confirmada -> exclui maiPago e recalcula fat-mai (BDD-27)
      await gastoService.deletarGasto("gasto-mar", USER_ANA, {
        escopoExclusao: "THIS_AND_FUTURE",
        targetCompetencia: "2027-03",
        acaoMesesFuturosPagos: "DELETE",
        mesesFuturosPagosConfirmados: ["2027-05"],
      });
      expect(gastoRepository.executarExclusaoComEscopoTransacional).toHaveBeenLastCalledWith(
        expect.objectContaining({
          idsParaExcluir: ["gasto-mar", "gasto-mai"],
          faturasParaRecalcular: ["fat-mar", "fat-mai"],
        }),
      );
    });

    it("CA-07 / BDD-09 / BDD-10: ALL_UNPAID exclui pendentes e atrasados, preserva pagos e encerra recorrencia", async () => {
      const janPago = makeGasto({ id: "gasto-jan", competencia: new Date(Date.UTC(2027, 0, 1)), status: "pago" });
      const fevAtrasado = makeGasto({ id: "gasto-fev", competencia: new Date(Date.UTC(2027, 1, 1)), status: "atrasado" });
      const marPend = makeGasto({ id: "gasto-mar", competencia: new Date(Date.UTC(2027, 2, 1)), status: "pendente" });
      const junPago = makeGasto({ id: "gasto-jun", competencia: new Date(Date.UTC(2027, 5, 1)), status: "pago" });

      (gastoRepository.buscarGastoPorId as jest.Mock).mockResolvedValue(marPend);
      (gastoRepository.listarGastosDaSerieRecorrente as jest.Mock).mockResolvedValue([janPago, fevAtrasado, marPend, junPago]);

      await gastoService.deletarGasto("gasto-mar", USER_ANA, {
        escopoExclusao: "ALL_UNPAID",
        targetCompetencia: "2027-03",
      });

      const call = (gastoRepository.executarExclusaoComEscopoTransacional as jest.Mock).mock.calls[0][0];
      expect(call.idsParaExcluir).toEqual(["gasto-fev", "gasto-mar"]);
      expect(call.atualizarDataFimSobreviventes.ids).toEqual(["gasto-jan", "gasto-jun"]);
      expect(call.atualizarDataFimSobreviventes.dataFimRecorrencia.toISOString().startsWith("2026-12-31")).toBe(true);
    });

    it("CA-08 / CA-12 / BDD-12 / BDD-18: recusa qualquer escopo quando o mes selecionado esta pago", async () => {
      const marPago = makeGasto({
        id: "gasto-mar",
        competencia: new Date(Date.UTC(2027, 2, 1)),
        status: "pago",
      });
      (gastoRepository.buscarGastoPorId as jest.Mock).mockResolvedValue(marPago);
      (gastoRepository.listarGastosDaSerieRecorrente as jest.Mock).mockResolvedValue([marPago]);

      for (const escopo of ["THIS_ONLY", "THIS_AND_FUTURE", "ALL_UNPAID"] as const) {
        await expect(
          gastoService.deletarGasto("gasto-mar", USER_ANA, {
            escopoExclusao: escopo,
            targetCompetencia: "2027-03",
          }),
        ).rejects.toMatchObject({
          statusCode: 409,
          code: "MES_SELECIONADO_PAGO",
          message: "Este mês já está pago. Reabra o pagamento deste mês para poder excluí-lo.",
        });
      }
      expect(gastoRepository.executarExclusaoComEscopoTransacional).not.toHaveBeenCalled();
    });

    it("CA-14 / BDD-21: retorna 400 para escopo invalido ou competencia invalida, 403 para parceiro e 404 para inexistente", async () => {
      await expect(
        gastoService.deletarGasto("gasto-mar", USER_ANA, {
          escopoExclusao: "INVALID" as any,
          targetCompetencia: "2027-03",
        }),
      ).rejects.toMatchObject({ statusCode: 400 });

      await expect(
        gastoService.deletarGasto("gasto-mar", USER_ANA, {
          escopoExclusao: "THIS_AND_FUTURE",
          targetCompetencia: "2027-13",
        }),
      ).rejects.toMatchObject({ statusCode: 400 });

      (gastoRepository.buscarGastoPorId as jest.Mock).mockResolvedValue(null);
      await expect(
        gastoService.deletarGasto("gasto-nao-existe", USER_ANA, {
          escopoExclusao: "THIS_ONLY",
          targetCompetencia: "2027-03",
        }),
      ).rejects.toMatchObject({ statusCode: 404 });

      (gastoRepository.buscarGastoPorId as jest.Mock).mockResolvedValue(makeGasto({ responsavelId: USER_ANA }));
      await expect(
        gastoService.deletarGasto("gasto-jan", USER_PARCEIRO, {
          escopoExclusao: "THIS_ONLY",
          targetCompetencia: "2027-03",
        }),
      ).rejects.toMatchObject({ statusCode: 403 });
    });
  });

  describe("deletarGasto com escopoExclusao — Modelo B (Recorrencia / virtual ID)", () => {
    const recBase = {
      id: REC_UUID,
      descricao: "Conta de Luz",
      tipo: "despesa",
      valor: 200,
      diaVencimento: 10,
      dataInicio: new Date(Date.UTC(2027, 0, 1)),
      dataFim: null,
      naoCompartilhar: false,
      observacao: null,
      categoriaId: "cat-1",
      responsavelId: USER_ANA,
      cartaoCreditoId: null,
    };

    it("BDD-02: THIS_ONLY em ID virtual cria tombstone sem encerrar a regra Recorrencia", async () => {
      (recorrenciaRepository.buscarRecorrenciaPorId as jest.Mock).mockResolvedValue(recBase);
      (gastoRepository.listarGastosDaSerieRecorrente as jest.Mock).mockResolvedValue([]);

      await gastoService.deletarGasto(`virtual-${REC_UUID}-2027-03`, USER_ANA, {
        escopoExclusao: "THIS_ONLY",
        targetCompetencia: "2027-03",
      });

      expect(gastoRepository.executarExclusaoComEscopoTransacional).toHaveBeenCalledWith(
        expect.objectContaining({
          idsParaExcluir: [],
          atualizarRecorrencia: undefined,
          tombstonesParaCriar: [
            expect.objectContaining({
              recorrenciaId: REC_UUID,
              competencia: new Date(Date.UTC(2027, 2, 1)),
            }),
          ],
        }),
      );
    });

    it("CA-07: ALL_UNPAID em ID virtual encerra a regra Recorrencia e preserva registros pagos", async () => {
      const janPago = makeGasto({
        id: "gasto-jan",
        recorrenciaId: REC_UUID,
        recorrenciaPaiId: null,
        competencia: new Date(Date.UTC(2027, 0, 1)),
        status: "pago",
      });
      const fevPend = makeGasto({
        id: "gasto-fev",
        recorrenciaId: REC_UUID,
        recorrenciaPaiId: null,
        competencia: new Date(Date.UTC(2027, 1, 1)),
        status: "pendente",
      });

      (recorrenciaRepository.buscarRecorrenciaPorId as jest.Mock).mockResolvedValue(recBase);
      (gastoRepository.listarGastosDaSerieRecorrente as jest.Mock).mockResolvedValue([janPago, fevPend]);

      await gastoService.deletarGasto(`virtual-${REC_UUID}-2027-03`, USER_ANA, {
        escopoExclusao: "ALL_UNPAID",
        targetCompetencia: "2027-03",
      });

      expect(gastoRepository.executarExclusaoComEscopoTransacional).toHaveBeenCalledWith(
        expect.objectContaining({
          idsParaExcluir: ["gasto-fev"],
          atualizarRecorrencia: expect.objectContaining({
            id: REC_UUID,
            marcarExcluida: true,
          }),
        }),
      );
    });
  });

  describe("CA-09 / BDD-13: projecao JIT respeita competenciasExcluidas", () => {
    it("nao projeta mes virtual que esteja em competenciasExcluidas", () => {
      const rec = {
        id: REC_UUID,
        descricao: "Conta de Luz",
        tipo: "despesa",
        valor: 200,
        diaVencimento: 10,
        dataInicio: new Date(Date.UTC(2027, 0, 1)),
        dataFim: new Date(Date.UTC(2027, 11, 31)),
        pausado: false,
        naoCompartilhar: false,
        categoriaId: "cat-1",
        responsavelId: USER_ANA,
      };

      const resultado = projecaoRecorrenciaService.gerarProjecoesJIT(
        [],
        [rec],
        {
          de: new Date(Date.UTC(2027, 1, 1)),
          ate: new Date(Date.UTC(2027, 3, 30, 23, 59, 59)),
        },
        { [REC_UUID]: ["2027-03"] },
      );

      const meses = resultado.map((r: any) => r.id);
      expect(meses).toContain(`virtual-${REC_UUID}-2027-02`);
      expect(meses).not.toContain(`virtual-${REC_UUID}-2027-03`);
      expect(meses).toContain(`virtual-${REC_UUID}-2027-04`);
    });
  });
});
