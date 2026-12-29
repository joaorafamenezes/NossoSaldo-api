import { gastoService } from "./gastoService";
import { gastoRepository } from "../../repositories/gasto/gastoRepository";
import { recorrenciaRepository } from "../../repositories/recorrencia/recorrenciaRepository";
import { cartaoCreditoRepository } from "../../repositories/cartaoCredito/cartaoCreditoRepository";
import { faturaCartaoRepository } from "../../repositories/faturaCartao/faturaCartaoRepository";
import { usuarioRepository } from "../../repositories/usuario/usuarioRepository";
import { contaConjuntaRepository } from "../../repositories/contaConjunta/contaConjuntaRepository";

jest.mock("../../repositories/gasto/gastoRepository", () => ({
  gastoRepository: {
    buscarGastoPorId: jest.fn(),
    listarGastosDaSerieRecorrente: jest.fn(),
    listarGastosExcluidosDaSerieRecorrente: jest.fn(),
    listarCompetenciasExcluidasPorSeries: jest.fn(),
    executarExclusaoComEscopoTransacional: jest.fn(),
    listarGastosPorResponsavelId: jest.fn(),
    atualizarGasto: jest.fn(),
    criarGastoUsuarioLogado: jest.fn(),
    deletarGasto: jest.fn(),
    listarModelosRecorrentesAtivosPorResponsaveis: jest.fn(),
    buscarGastoGeradoPorRecorrencia: jest.fn(),
    listarLancamentosBasePorGastoId: jest.fn(),
    calcularDataVencimentoRecorrente: jest.fn((original: Date, competencia: Date) =>
      new Date(Date.UTC(competencia.getUTCFullYear(), competencia.getUTCMonth(), Math.min(original.getUTCDate(), 28))),
    ),
  },
}));
jest.mock("../../repositories/recorrencia/recorrenciaRepository", () => ({
  recorrenciaRepository: {
    buscarRecorrenciaPorId: jest.fn(),
    listarRecorrenciasAtivasNoPeriodo: jest.fn(),
    atualizarRecorrencia: jest.fn(),
    deletarRecorrencia: jest.fn(),
  },
}));
jest.mock("../../repositories/cartaoCredito/cartaoCreditoRepository", () => ({
  cartaoCreditoRepository: { buscarCartaoCreditoPorId: jest.fn() },
}));
jest.mock("../../repositories/faturaCartao/faturaCartaoRepository", () => ({
  faturaCartaoRepository: {
    buscarOuCriarFaturaPorCompetencia: jest.fn(),
    recalcularValorTotal: jest.fn(),
  },
}));
jest.mock("../../repositories/usuario/usuarioRepository", () => ({
  usuarioRepository: { listarUsuarioPorId: jest.fn() },
}));
jest.mock("../../repositories/contaConjunta/contaConjuntaRepository", () => ({
  contaConjuntaRepository: { listarContasConjuntasPorUsuarioId: jest.fn() },
}));

const g = gastoRepository as unknown as Record<string, jest.Mock>;
const r = recorrenciaRepository as unknown as Record<string, jest.Mock>;
const cards = cartaoCreditoRepository as unknown as Record<string, jest.Mock>;
const invoices = faturaCartaoRepository as unknown as Record<string, jest.Mock>;
const users = usuarioRepository as unknown as Record<string, jest.Mock>;
const joint = contaConjuntaRepository as unknown as Record<string, jest.Mock>;

const REC = "11111111-2222-3333-4444-555555555555";
const mes = (m: number) => new Date(Date.UTC(2027, m - 1, 1));
const fimMes = (year: number, m: number) => new Date(Date.UTC(year, m, 0, 23, 59, 59, 999));
const virtual = (m: string) => 'virtual-' + REC + '-' + m;
const CARD_MSG = "Este mês já está pago. Reabra o pagamento pela tela de faturas para poder excluí-lo.";

function gasto(m: number, extra: Record<string, any> = {}) {
  return {
    id: "g" + m,
    descricao: "Conta de Luz",
    tipo: "despesa",
    status: "pendente",
    origemLancamento: "recorrente",
    naoCompartilhar: false,
    valor: 200,
    competencia: mes(m),
    dataVencimento: new Date(Date.UTC(2027, m - 1, 10)),
    dataPagamento: null,
    observacao: null,
    categoriaId: "cat",
    responsavelId: "ana",
    cartaoCreditoId: null,
    faturaCartaoId: null,
    recorrenciaPaiId: "g1",
    recorrenciaId: null,
    dataInicioRecorrencia: mes(1),
    dataFimRecorrencia: null,
    ...extra,
  };
}

function regra(extra: Record<string, any> = {}) {
  return {
    id: REC,
    descricao: "Internet",
    tipo: "despesa",
    valor: 100,
    diaVencimento: 5,
    dataInicio: mes(1),
    dataFim: null,
    responsavelId: "ana",
    categoriaId: "cat",
    naoCompartilhar: true,
    observacao: "obs",
    cartaoCreditoId: null,
    ...extra,
  };
}

function serie(items: ReturnType<typeof gasto>[], selected = items[0]) {
  g.buscarGastoPorId.mockResolvedValue(selected);
  g.listarGastosDaSerieRecorrente.mockResolvedValue(items);
  return selected;
}

function deletar(id: string, escopoExclusao: any, targetCompetencia?: string, extra: Record<string, any> = {}) {
  return gastoService.deletarGasto(id, "ana", { escopoExclusao, targetCompetencia, ...extra });
}

function salvo() {
  expect(g.executarExclusaoComEscopoTransacional).toHaveBeenCalledTimes(1);
  return g.executarExclusaoComEscopoTransacional.mock.calls[0][0];
}

describe("Exclusão com escopo — cenários complementares do serviço", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    g.listarGastosExcluidosDaSerieRecorrente.mockResolvedValue([]);
    g.listarGastosDaSerieRecorrente.mockResolvedValue([]);
    g.listarCompetenciasExcluidasPorSeries.mockResolvedValue({});
    g.executarExclusaoComEscopoTransacional.mockResolvedValue({ ok: true });
    r.buscarRecorrenciaPorId.mockResolvedValue(regra());
    cards.buscarCartaoCreditoPorId.mockResolvedValue({ id: "card", usuarioId: "ana" });
    invoices.buscarOuCriarFaturaPorCompetencia.mockResolvedValue({ id: "fat-nova" });
    invoices.recalcularValorTotal.mockResolvedValue(undefined);
  });

  describe("validação de parâmetros", () => {
    it.each(["2027-00", "2027-13", "2027-13-01", "2027-02-00", "2027-02-32", "invalido", new Date("invalid")])(
      "recusa competência inválida %s sem gravar",
      async (target) => {
        const u = gasto(3);
        serie([gasto(1), u], u);
        await expect(deletar("g3", "THIS_ONLY", target as any)).rejects.toMatchObject({ statusCode: 400 });
        expect(g.executarExclusaoComEscopoTransacional).not.toHaveBeenCalled();
      },
    );

    it.each([
      ["2027-03-15", "2027-03", "g3"],
      ["2027-04-15T10:00:00.000Z", "2027-04", "g4"],
      [mes(5), "2027-05", "g5"],
    ])("aceita competência %s", async (target, expected, id) => {
      const items = [gasto(1), gasto(3), gasto(4), gasto(5)];
      serie(items);
      await expect(deletar("g1", "THIS_ONLY", target as any)).resolves.toMatchObject({ targetCompetencia: expected });
      expect(salvo().idsParaExcluir).toEqual([id]);
    });

    it("usa a competência do próprio registro quando targetCompetencia é vazia", async () => {
      const u = gasto(3);
      serie([gasto(1), u], u);
      await deletar("g3", "THIS_ONLY", "");
      expect(salvo().idsParaExcluir).toEqual(["g3"]);
    });

    it("recusa ação inválida para meses futuros pagos", async () => {
      serie([gasto(1)]);
      await expect(
        deletar("g1", "THIS_AND_FUTURE", "2027-01", { acaoMesesFuturosPagos: "OUTRA" }),
      ).rejects.toMatchObject({ statusCode: 400 });
      expect(g.executarExclusaoComEscopoTransacional).not.toHaveBeenCalled();
    });

    it("recusa exclusão com escopo para lançamento não recorrente", async () => {
      serie([gasto(1, { origemLancamento: "unico" })]);
      await expect(deletar("g1", "ALL_UNPAID", "2027-01")).rejects.toMatchObject({ statusCode: 400 });
      expect(g.executarExclusaoComEscopoTransacional).not.toHaveBeenCalled();
    });

    it("propaga falha transacional", async () => {
      serie([gasto(1)]);
      g.executarExclusaoComEscopoTransacional.mockRejectedValueOnce(new Error("falha"));
      await expect(deletar("g1", "ALL_UNPAID", "2027-01")).rejects.toThrow("falha");
    });
  });

  describe("contexto de exclusão", () => {
    it("consulta ocorrência virtual usando o mês do id e ordena futuros pagos", async () => {
      r.buscarRecorrenciaPorId.mockResolvedValue(regra({ cartaoCreditoId: "card" }));
      g.listarGastosDaSerieRecorrente.mockResolvedValue([
        gasto(6, { status: "pago" }),
        gasto(3, { status: "pago", cartaoCreditoId: null }),
        gasto(4, { status: "pago", dataPagamento: mes(4) }),
      ]);
      await expect(gastoService.obterContextoExclusao(virtual("2027-03"), "ana")).resolves.toEqual({
        isRecorrente: true,
        targetCompetencia: "2027-03",
        mesSelecionadoPago: true,
        isCartaoCredito: true,
        mesesFuturosPagos: [
          { competencia: "2027-04", valor: 200, dataPagamento: mes(4).toISOString() },
          { competencia: "2027-06", valor: 200, dataPagamento: null },
        ],
      });
    });

    it("prioriza a competência informada na consulta virtual", async () => {
      g.listarGastosDaSerieRecorrente.mockResolvedValue([gasto(5, { cartaoCreditoId: "card-5" })]);
      await expect(
        gastoService.obterContextoExclusao(virtual("2027-03"), "ana", "2027-05"),
      ).resolves.toMatchObject({ targetCompetencia: "2027-05", mesSelecionadoPago: false, isCartaoCredito: true });
      await expect(
        gastoService.obterContextoExclusao(virtual("2027-03"), "ana", ""),
      ).resolves.toMatchObject({ targetCompetencia: "2027-03", isCartaoCredito: false });
    });

    it("recusa contexto de id virtual inválido, inexistente ou de outro usuário", async () => {
      await expect(gastoService.obterContextoExclusao("virtual-invalido", "ana")).rejects.toMatchObject({ statusCode: 404 });
      await expect(gastoService.obterContextoExclusao(virtual("2027-03"), "parceiro")).rejects.toMatchObject({ statusCode: 403 });
      r.buscarRecorrenciaPorId.mockResolvedValue(null);
      await expect(gastoService.obterContextoExclusao(virtual("2027-03"), "ana")).rejects.toMatchObject({ statusCode: 404 });
    });

    it.each(["unico", "parcelado"])("informa que lançamento %s não é recorrente", async (origemLancamento) => {
      serie([gasto(2, { origemLancamento, status: "pago" })]);
      await expect(gastoService.obterContextoExclusao("g2", "ana")).resolves.toEqual({
        isRecorrente: false,
        targetCompetencia: "2027-02",
        mesSelecionadoPago: true,
        isCartaoCredito: false,
        mesesFuturosPagos: [],
      });
      expect(g.listarGastosDaSerieRecorrente).not.toHaveBeenCalled();
    });

    it("consulta série pelo id do próprio gasto quando não há vínculos", async () => {
      serie([gasto(1, { recorrenciaPaiId: null, cartaoCreditoId: "card" })], gasto(1));
      g.buscarGastoPorId.mockResolvedValue(gasto(1, { recorrenciaPaiId: null, cartaoCreditoId: "card" }));
      g.listarGastosDaSerieRecorrente.mockResolvedValue([]);
      await expect(gastoService.obterContextoExclusao("g1", "ana")).resolves.toMatchObject({
        isRecorrente: true,
        mesSelecionadoPago: false,
        isCartaoCredito: true,
      });
      expect(g.listarGastosDaSerieRecorrente).toHaveBeenCalledWith("g1");
    });

    it("lista competências excluídas somente quando há séries", async () => {
      await expect(gastoService.listarCompetenciasExcluidasPorSeries([])).resolves.toEqual({});
      expect(g.listarCompetenciasExcluidasPorSeries).not.toHaveBeenCalled();
      g.listarCompetenciasExcluidasPorSeries.mockResolvedValue({ g1: ["2027-03"] });
      await expect(gastoService.listarCompetenciasExcluidasPorSeries(["g1"])).resolves.toEqual({ g1: ["2027-03"] });
    });
  });

  describe("bloqueio de cartão pago e concorrência", () => {
    it.each(["THIS_ONLY", "THIS_AND_FUTURE", "ALL_UNPAID"])(
      "recusa %s para mês pago em cartão em ambos os modelos",
      async (escopo) => {
        const pago = gasto(3, { status: "pago", cartaoCreditoId: "card" });
        serie([gasto(1), pago], pago);
        await expect(deletar("g3", escopo, "2027-03")).rejects.toMatchObject({
          statusCode: 409,
          code: "MES_SELECIONADO_PAGO",
          message: CARD_MSG,
        });
        g.listarGastosDaSerieRecorrente.mockResolvedValue([pago]);
        await expect(deletar(virtual("2027-03"), escopo)).rejects.toMatchObject({
          statusCode: 409,
          code: "MES_SELECIONADO_PAGO",
          message: CARD_MSG,
        });
        expect(g.executarExclusaoComEscopoTransacional).not.toHaveBeenCalled();
      },
    );

    it("exige escolha para futuros pagos virtuais e rejeita lista desatualizada", async () => {
      g.listarGastosDaSerieRecorrente.mockResolvedValue([gasto(3), gasto(5, { status: "pago" })]);
      await expect(deletar(virtual("2027-03"), "THIS_AND_FUTURE")).rejects.toMatchObject({
        statusCode: 400,
        code: "FUTUROS_PAGOS_REQUER_ESCOLHA",
        details: { mesesFuturosPagos: [{ competencia: "2027-05", valor: 200, dataPagamento: null }] },
      });
      await expect(
        deletar(virtual("2027-03"), "THIS_AND_FUTURE", undefined, {
          acaoMesesFuturosPagos: "DELETE",
          mesesFuturosPagosConfirmados: ["2027-04"],
        }),
      ).rejects.toMatchObject({ statusCode: 409, code: "FUTUROS_PAGOS_DESATUALIZADOS" });
      expect(g.executarExclusaoComEscopoTransacional).not.toHaveBeenCalled();
    });
  });

  describe("séries da tabela Recorrencia", () => {
    it("recusa exclusão virtual inválida, inexistente ou sem permissão", async () => {
      await expect(deletar("virtual-invalido", "THIS_ONLY")).rejects.toMatchObject({ statusCode: 404 });
      await expect(
        gastoService.deletarGasto(virtual("2027-03"), "parceiro", { escopoExclusao: "THIS_ONLY" }),
      ).rejects.toMatchObject({ statusCode: 403 });
      r.buscarRecorrenciaPorId.mockResolvedValue(null);
      await expect(deletar(virtual("2027-03"), "THIS_ONLY")).rejects.toMatchObject({ statusCode: 404 });
      expect(g.executarExclusaoComEscopoTransacional).not.toHaveBeenCalled();
    });

    it.each([
      ["2027-03", "g3", ["fat3"]],
      ["2027-04", "g4", []],
    ])("THIS_ONLY exclui registro físico vinculado à regra em %s", async (target, id, faturas) => {
      const fisicos = [gasto(3, { recorrenciaId: REC, faturaCartaoId: "fat3" }), gasto(4, { recorrenciaId: REC })];
      serie(fisicos);
      await deletar("g3", "THIS_ONLY", target);
      expect(salvo()).toMatchObject({ idsParaExcluir: [id], faturasParaRecalcular: faturas, tombstonesParaCriar: [] });
    });

    it("usa registros físicos da série quando a regra vinculada não existe mais", async () => {
      const a = gasto(1, { recorrenciaId: REC });
      const b = gasto(2, { recorrenciaId: REC });
      serie([a, b], b);
      r.buscarRecorrenciaPorId.mockResolvedValue(null);
      await deletar("g2", "THIS_ONLY");
      expect(salvo().idsParaExcluir).toEqual(["g2"]);
    });

    it("não duplica tombstone virtual já excluído e grava fim definido da regra", async () => {
      g.listarGastosExcluidosDaSerieRecorrente.mockResolvedValueOnce([gasto(3)]);
      await deletar(virtual("2027-03"), "THIS_ONLY");
      expect(salvo().tombstonesParaCriar).toEqual([]);

      g.executarExclusaoComEscopoTransacional.mockClear();
      r.buscarRecorrenciaPorId.mockResolvedValue(regra({ dataInicio: null, dataFim: mes(12) }));
      await deletar(virtual("2027-04"), "THIS_ONLY");
      expect(salvo().tombstonesParaCriar).toEqual([
        expect.objectContaining({
          recorrenciaId: REC,
          competencia: mes(4),
          dataInicioRecorrencia: null,
          dataFimRecorrencia: mes(12),
          observacao: "obs",
          naoCompartilhar: true,
        }),
      ]);
    });

    it("THIS_AND_FUTURE preserva anteriores e futuros pagos escolhidos", async () => {
      g.listarGastosDaSerieRecorrente.mockResolvedValue([
        gasto(1),
        gasto(3, { faturaCartaoId: "fat3" }),
        gasto(4),
        gasto(5, { status: "pago", faturaCartaoId: "fat5" }),
      ]);
      await deletar(virtual("2027-03"), "THIS_AND_FUTURE", "2027-03", { acaoMesesFuturosPagos: "PRESERVE" });
      expect(salvo()).toMatchObject({
        idsParaExcluir: ["g3", "g4"],
        faturasParaRecalcular: ["fat3"],
        atualizarDataFimSobreviventes: { ids: ["g1", "g5"], dataFimRecorrencia: fimMes(2027, 2) },
        atualizarRecorrencia: { id: REC, dataFim: fimMes(2027, 2), marcarExcluida: false },
      });
    });

    it("THIS_AND_FUTURE no primeiro mês exclui futuros pagos confirmados e encerra a regra", async () => {
      g.listarGastosDaSerieRecorrente.mockResolvedValue([
        gasto(1),
        gasto(5, { status: "pago", faturaCartaoId: "fat5" }),
      ]);
      await deletar(virtual("2027-01"), "THIS_AND_FUTURE", undefined, {
        acaoMesesFuturosPagos: "DELETE",
        mesesFuturosPagosConfirmados: ["2027-05"],
      });
      expect(salvo()).toMatchObject({
        idsParaExcluir: ["g1", "g5"],
        faturasParaRecalcular: ["fat5"],
        atualizarDataFimSobreviventes: undefined,
        atualizarRecorrencia: { id: REC, marcarExcluida: true },
      });
    });

    it("ALL_UNPAID virtual recalcula faturas e encerra regra sem sobreviventes", async () => {
      g.listarGastosDaSerieRecorrente.mockResolvedValue([
        gasto(1, { faturaCartaoId: "fat1" }),
        gasto(2, { status: "atrasado" }),
      ]);
      await deletar(virtual("2027-02"), "ALL_UNPAID");
      expect(salvo()).toMatchObject({
        idsParaExcluir: ["g1", "g2"],
        faturasParaRecalcular: ["fat1"],
        atualizarDataFimSobreviventes: undefined,
        atualizarRecorrencia: { id: REC, marcarExcluida: true, dataFim: fimMes(2026, 12) },
      });
    });
  });

  describe("séries gravadas em Gasto", () => {
    it("promove primeiro filho ao excluir a raiz e recalcula sua fatura", async () => {
      serie([
        gasto(1, { faturaCartaoId: "fat1", dataFimRecorrencia: mes(12) }),
        gasto(3),
        gasto(2),
      ]);
      await deletar("g1", "THIS_ONLY");
      expect(salvo()).toMatchObject({
        idsParaExcluir: ["g1"],
        faturasParaRecalcular: ["fat1"],
        promoverRaiz: {
          antigaRaizId: "g1",
          novaRaizId: "g2",
          dataInicioRecorrencia: mes(1),
          dataFimRecorrencia: mes(12),
        },
      });
    });

    it.each([true, false])("desloca raiz de cartão ignorando meses já excluídos (cartão encontrado: %s)", async (found) => {
      serie([gasto(1, {
        cartaoCreditoId: "card",
        faturaCartaoId: "fat1",
        dataInicioRecorrencia: null,
        dataFimRecorrencia: mes(12),
      })]);
      g.listarGastosExcluidosDaSerieRecorrente.mockResolvedValue([gasto(2)]);
      if (!found) cards.buscarCartaoCreditoPorId.mockResolvedValue(null);
      await deletar("g1", "THIS_ONLY", "2027-01");
      expect(salvo()).toMatchObject({
        idsParaExcluir: [],
        deslocarRaiz: {
          raizId: "g1",
          novaCompetencia: mes(3),
          novaDataVencimento: new Date(Date.UTC(2027, 2, 10)),
          novaFaturaCartaoId: found ? "fat-nova" : null,
        },
        faturasParaRecalcular: found ? ["fat-nova", "fat1"] : ["fat1"],
        tombstonesParaCriar: [expect.objectContaining({ competencia: mes(1), recorrenciaPaiId: "g1" })],
      });
    });

    it.each([["fat1", ["fat1"]], [null, []]])(
      "exclui a única ocorrência de série que termina no mesmo mês (fatura %s)",
      async (fatura, faturas) => {
        serie([gasto(1, { dataFimRecorrencia: mes(1), faturaCartaoId: fatura })]);
        await deletar("g1", "THIS_ONLY");
        expect(salvo()).toMatchObject({
          idsParaExcluir: ["g1"],
          deslocarRaiz: undefined,
          faturasParaRecalcular: faturas,
        });
      },
    );

    it("não cria tombstone duplicado para mês projetado já excluído", async () => {
      serie([gasto(1)]);
      g.listarGastosExcluidosDaSerieRecorrente.mockResolvedValue([gasto(3)]);
      await deletar("g1", "THIS_ONLY", "2027-03");
      expect(salvo()).toMatchObject({ idsParaExcluir: [], tombstonesParaCriar: [] });
    });

    it("THIS_AND_FUTURE em mês projetado grava tombstone e mantém anteriores", async () => {
      serie([gasto(1, { dataInicioRecorrencia: null, dataFimRecorrencia: mes(12) })]);
      await deletar("g1", "THIS_AND_FUTURE", "2027-03", { acaoMesesFuturosPagos: "DELETE" });
      expect(salvo()).toMatchObject({
        idsParaExcluir: [],
        atualizarDataFimSobreviventes: { ids: ["g1"], dataFimRecorrencia: fimMes(2027, 2) },
        tombstonesParaCriar: [
          expect.objectContaining({
            competencia: mes(3),
            recorrenciaPaiId: "g1",
            dataInicioRecorrencia: mes(1),
            dataFimRecorrencia: fimMes(2027, 2),
          }),
        ],
      });
    });

    it("THIS_AND_FUTURE a partir da raiz promove futuro pago preservado", async () => {
      const raiz = gasto(1);
      serie([raiz, gasto(4, { status: "pago" }), gasto(3, { status: "pago" })]);
      await deletar("g1", "THIS_AND_FUTURE", "2027-01", { acaoMesesFuturosPagos: "PRESERVE" });
      expect(salvo()).toMatchObject({
        idsParaExcluir: ["g1"],
        promoverRaiz: expect.objectContaining({ antigaRaizId: "g1", novaRaizId: "g3" }),
        atualizarDataFimSobreviventes: { ids: ["g3", "g4"], dataFimRecorrencia: fimMes(2026, 12) },
      });
    });

    it("THIS_AND_FUTURE sem sobreviventes exclui toda a série quando todos estão pendentes", async () => {
      serie([gasto(1), gasto(2)]);
      await deletar("g1", "THIS_AND_FUTURE", "2027-01");
      expect(salvo()).toMatchObject({
        idsParaExcluir: ["g1", "g2"],
        promoverRaiz: undefined,
        atualizarDataFimSobreviventes: undefined,
      });
    });

    it("ALL_UNPAID promove o primeiro mês pago e recalcula faturas dos não pagos", async () => {
      const mar = gasto(3, { faturaCartaoId: "fat3" });
      serie([
        gasto(1),
        mar,
        gasto(6, { status: "pago" }),
        gasto(4, { status: "pago" }),
      ], mar);
      await deletar("g3", "ALL_UNPAID", "2027-03");
      expect(salvo()).toMatchObject({
        idsParaExcluir: ["g1", "g3"],
        faturasParaRecalcular: ["fat3"],
        promoverRaiz: {
          antigaRaizId: "g1",
          novaRaizId: "g4",
          dataInicioRecorrencia: mes(1),
          dataFimRecorrencia: fimMes(2026, 12),
        },
        atualizarDataFimSobreviventes: { ids: ["g4", "g6"], dataFimRecorrencia: fimMes(2026, 12) },
      });
    });

    it("ALL_UNPAID exclui recorrente sem vínculo mesmo quando a consulta da série vem vazia", async () => {
      const unicoNaSerie = gasto(2, {
        recorrenciaPaiId: null,
        dataVencimento: null,
        observacao: "obs",
      });
      g.buscarGastoPorId.mockResolvedValue(unicoNaSerie);
      g.listarGastosDaSerieRecorrente.mockResolvedValue([]);
      await deletar("g2", "ALL_UNPAID");
      expect(g.listarGastosDaSerieRecorrente).toHaveBeenCalledWith("g2");
      expect(salvo()).toMatchObject({ idsParaExcluir: ["g2"], promoverRaiz: undefined });
    });

    it("cria tombstone usando a competência alvo quando a raiz não tem vencimento", async () => {
      serie([gasto(1, { dataVencimento: null })]);
      await deletar("g1", "THIS_ONLY", "2027-03");
      expect(salvo().tombstonesParaCriar[0]).toMatchObject({
        competencia: mes(3),
        dataVencimento: mes(3),
      });
    });
  });

  describe("persistência das exclusões na listagem e edição", () => {
    const recorrente = gasto(1);
    const outro = gasto(1, { id: "outro", recorrenciaPaiId: "outro", descricao: "Internet" });
    const unico = gasto(1, { id: "unico", origemLancamento: "unico", recorrenciaPaiId: null });

    beforeEach(() => {
      users.listarUsuarioPorId.mockResolvedValue({ id: "ana" });
      joint.listarContasConjuntasPorUsuarioId.mockResolvedValue([
        { usuario1Id: "ana", usuario2Id: "parceiro" },
        { usuario1Id: "outro-usuario", usuario2Id: "ana" },
      ]);
      r.listarRecorrenciasAtivasNoPeriodo.mockResolvedValue([regra()]);
      g.listarGastosPorResponsavelId.mockResolvedValue([recorrente, outro, unico]);
      g.listarCompetenciasExcluidasPorSeries.mockResolvedValue({
        g1: ["2027-04", "2027-03"],
        [REC]: ["2027-03"],
      });
    });

    it.each([
      [{ competencia: "2027-03" }],
      [{ de: "2027-03-01", ate: "2027-04-30" }],
    ])("anexa meses excluídos e não projeta ocorrências excluídas com filtro %j", async (filtro) => {
      const resultado: any[] = await gastoService.listarGastosPorResponsavelId("ana", filtro);
      expect(resultado.find((x) => x.id === "g1").competenciasExcluidas).toEqual(["2027-03", "2027-04"]);
      expect(resultado.find((x) => x.id === "outro")).toEqual(outro);
      expect(resultado.find((x) => x.id === "unico")).toEqual(unico);
      expect(resultado.some((x) => x.id === virtual("2027-03"))).toBe(false);
      expect(r.listarRecorrenciasAtivasNoPeriodo).toHaveBeenCalledWith(
        ["ana", "parceiro", "outro-usuario"],
        expect.any(Date),
        expect.any(Date),
      );
    });

    it("anexa meses excluídos sem filtro e não consulta exclusões quando não há séries", async () => {
      const resultado: any[] = await gastoService.listarGastosPorResponsavelId("ana");
      expect(resultado[0].competenciasExcluidas).toEqual(["2027-03", "2027-04"]);
      expect(resultado.slice(1)).toEqual([outro, unico]);

      g.listarCompetenciasExcluidasPorSeries.mockClear();
      g.listarGastosPorResponsavelId.mockResolvedValue([unico]);
      await expect(gastoService.listarGastosPorResponsavelId("ana")).resolves.toEqual([unico]);
      r.listarRecorrenciasAtivasNoPeriodo.mockResolvedValue([]);
      await expect(
        gastoService.listarGastosPorResponsavelId("ana", { competencia: "2027-03" }),
      ).resolves.toEqual([unico]);
      expect(g.listarCompetenciasExcluidasPorSeries).not.toHaveBeenCalled();
    });

    it.each(["ALL_SERIES", "THIS_AND_FUTURE"] as const)(
      "edição %s não recria meses excluídos",
      async (escopoEdicao) => {
        const itens = [1, 2, 4].map((m) => gasto(m, { dataFimRecorrencia: mes(4) }));
        serie(itens, itens[0]);
        g.listarGastosExcluidosDaSerieRecorrente.mockResolvedValue([gasto(3)]);
        g.atualizarGasto.mockImplementation(async (id: string, data: any) => ({ id, ...data }));
        g.criarGastoUsuarioLogado.mockImplementation(async (data: any) => ({ id: "novo", ...data }));

        await gastoService.atualizarGasto(
          "g1",
          { valor: 250, escopoEdicao, targetCompetencia: "2027-01" } as any,
          "ana",
        );

        const criados = g.criarGastoUsuarioLogado.mock.calls.map((c) => c[0].competencia);
        const atualizados = g.atualizarGasto.mock.calls.map((c) => c[1].competencia);
        expect(criados).not.toContainEqual(mes(3));
        expect(atualizados).not.toContainEqual(mes(3));
        expect(g.atualizarGasto).toHaveBeenCalled();
      },
    );
  });
});


describe("Exclusão com escopo — operações seguintes na mesma série", () => {
  const editar = (id: string, data: Record<string, any>) => gastoService.atualizarGasto(id, data as any, "ana");

  beforeEach(() => {
    jest.clearAllMocks();
    g.listarGastosExcluidosDaSerieRecorrente.mockResolvedValue([]);
    g.listarGastosDaSerieRecorrente.mockResolvedValue([]);
    g.atualizarGasto.mockImplementation(async (id: string, data: any) => ({ id, ...data }));
    g.criarGastoUsuarioLogado.mockImplementation(async (data: any) => ({ id: "novo", ...data }));
    g.deletarGasto.mockResolvedValue({});
    r.buscarRecorrenciaPorId.mockResolvedValue(regra());
    r.atualizarRecorrencia.mockImplementation(async (id: string, data: any) => ({ id, ...data }));
    cards.buscarCartaoCreditoPorId.mockResolvedValue({ id: "card", usuarioId: "ana" });
    invoices.buscarOuCriarFaturaPorCompetencia.mockResolvedValue({ id: "fat-nova" });
    invoices.recalcularValorTotal.mockResolvedValue(undefined);
    joint.listarContasConjuntasPorUsuarioId.mockResolvedValue([]);
  });

  it("edição virtual a partir de um mês não recria mês anterior excluído", async () => {
    g.listarGastosDaSerieRecorrente.mockResolvedValue([
      gasto(1, { recorrenciaId: REC }),
      gasto(4, { recorrenciaId: REC, status: "pago", faturaCartaoId: "fat4" }),
      gasto(5, { recorrenciaId: REC }),
    ]);
    g.listarGastosExcluidosDaSerieRecorrente.mockResolvedValue([gasto(2, { recorrenciaId: REC })]);
    r.buscarRecorrenciaPorId.mockResolvedValue(regra({ cartaoCreditoId: "card" }));

    await expect(editar(virtual("2027-04"), {
      escopoEdicao: "THIS_AND_FUTURE",
      descricao: "Nova",
      tipo: "receita",
      valor: "150",
      naoCompartilhar: false,
      observacao: null,
      dataVencimento: new Date(Date.UTC(2027, 3, 12)),
      dataFimRecorrencia: mes(12),
      status: "pendente",
      dataPagamento: null,
    })).resolves.toMatchObject({ id: "g4", descricao: "Nova", status: "pendente" });

    expect(g.criarGastoUsuarioLogado.mock.calls.map((c) => c[0].competencia)).toEqual([mes(3)]);
    expect(g.atualizarGasto.mock.calls.map((c) => c[0])).toEqual(["g4", "g5"]);
    expect(g.atualizarGasto.mock.calls[1][1]).not.toHaveProperty("status");
    expect(invoices.recalcularValorTotal).toHaveBeenCalledWith("fat4");
    expect(invoices.recalcularValorTotal).toHaveBeenCalledWith("fat-nova");
  });

  it.each([null, mes(12)])("edição virtual de toda a série atualiza data final %s", async (dataFimRecorrencia) => {
    g.listarGastosDaSerieRecorrente.mockResolvedValue([gasto(1, { recorrenciaId: REC }), gasto(2, { recorrenciaId: REC })]);
    await editar(virtual("2027-02"), { escopoEdicao: "ALL_SERIES", dataFimRecorrencia, cartaoCreditoId: null });
    expect(r.atualizarRecorrencia).toHaveBeenCalledWith(REC, expect.objectContaining({ dataFim: dataFimRecorrencia }));
    expect(g.atualizarGasto).toHaveBeenCalledTimes(2);
    expect(g.criarGastoUsuarioLogado).not.toHaveBeenCalled();
  });

  it.each([
    [{ status: "pago" }, null, "pago", new Date(Date.UTC(2027, 0, 5, 12))],
    [{ status: "atrasado", observacao: null }, "card", "atrasado", null],
    [{ dataPagamento: mes(2) }, null, "pendente", mes(2)],
  ])("registra pagamento virtual pelo escopo padrão %# com %j", async (data, cartao, status, pagamento) => {
    r.buscarRecorrenciaPorId.mockResolvedValue(regra({
      cartaoCreditoId: cartao,
      observacao: cartao ? null : "obs",
    }));
    await editar(virtual("2027-01"), data);
    expect(g.criarGastoUsuarioLogado).toHaveBeenCalledWith(expect.objectContaining({
      competencia: mes(1),
      status,
      dataPagamento: pagamento,
    }));
  });

  it("recusa edição de id virtual inválido", async () => {
    await expect(editar("virtual-invalido", {})).rejects.toMatchObject({ statusCode: 404 });
  });

  it.each([
    [{ valor: 300 }, { status: "pendente" }, "pendente", null, false],
    [{ status: "pago" }, { status: "pendente" }, "pago", new Date(Date.UTC(2027, 3, 5, 12)), true],
    [{ status: "pago" }, { status: "pendente", dataPagamento: mes(3) }, "pago", mes(3), false],
    [{ status: "pendente" }, { status: "pago", dataPagamento: mes(4) }, "pendente", null, true],
    [{ status: "pago" }, { status: "pago", dataPagamento: mes(4) }, "pago", mes(4), false],
    [{ dataPagamento: mes(3) }, { status: "pago" }, "pago", mes(3), false],
  ])(
    "edita somente um mês virtual existente mantendo dados não alterados %#",
    async (data, estado, status, pagamento, cartao) => {
      const existente = gasto(4, {
        recorrenciaId: REC,
        faturaCartaoId: cartao ? "fat-antiga" : null,
        ...estado,
      });
      g.listarGastosDaSerieRecorrente.mockResolvedValue([gasto(1, { recorrenciaId: REC }), existente]);
      await editar(virtual("2027-04"), {
        escopoEdicao: "THIS_ONLY",
        ...(cartao ? { cartaoCreditoId: "card" } : {}),
        ...data,
      });
      expect(g.atualizarGasto).toHaveBeenCalledWith("g4", expect.objectContaining({
        competencia: mes(4),
        status,
        dataPagamento: pagamento,
      }));
      if (cartao) {
        expect(invoices.recalcularValorTotal).toHaveBeenCalledWith("fat-antiga");
        expect(invoices.recalcularValorTotal).toHaveBeenCalledWith("fat-nova");
      }
    },
  );

  it("cria ocorrência virtual de cartão ao editá-la individualmente", async () => {
    await editar(virtual("2027-04"), {
      escopoEdicao: "THIS_ONLY",
      competencia: mes(4),
      cartaoCreditoId: "card",
      descricao: "Editada",
      tipo: "despesa",
      naoCompartilhar: true,
      valor: 80,
      observacao: "x",
      dataVencimento: new Date(Date.UTC(2027, 3, 8)),
    });
    expect(g.criarGastoUsuarioLogado).toHaveBeenCalledWith(expect.objectContaining({
      descricao: "Editada",
      valor: 80,
      faturaCartaoId: "fat-nova",
      recorrenciaId: REC,
    }));
    expect(invoices.recalcularValorTotal).toHaveBeenCalledWith("fat-nova");
  });

  it.each([
    [{ status: "pendente" }, {}, "pendente", null],
    [{ status: "pendente" }, { status: "pago" }, "pago", new Date(Date.UTC(2027, 3, 10))],
    [{ status: "pendente", dataPagamento: mes(3) }, { status: "pago" }, "pago", mes(3)],
    [{ status: "pago", dataPagamento: mes(4) }, { status: "pendente" }, "pendente", null],
    [{ status: "pago", dataPagamento: mes(4) }, { status: "pago" }, "pago", mes(4)],
    [{ status: "pago" }, {}, "pago", null],
    [{ status: "pago" }, { dataPagamento: mes(2) }, "pago", mes(2)],
  ])("edita mês físico de cartão após exclusão de outro mês %#", async (estado, data, status, pagamento) => {
    const raiz = gasto(1, { cartaoCreditoId: "card", faturaCartaoId: "fat1" });
    const abril = gasto(4, {
      cartaoCreditoId: "card",
      faturaCartaoId: "fat4",
      dataVencimento: null,
      ...estado,
    });
    g.listarGastosDaSerieRecorrente.mockResolvedValue([raiz, abril]);
    g.buscarGastoPorId.mockImplementation(async (id: string) => id === "g1" ? raiz : abril);
    g.listarGastosExcluidosDaSerieRecorrente.mockResolvedValue([gasto(3)]);

    await editar("g4", { escopoEdicao: "THIS_ONLY", ...data });
    expect(g.atualizarGasto).toHaveBeenCalledWith("g4", expect.objectContaining({
      competencia: mes(4),
      status,
      dataPagamento: pagamento,
      faturaCartaoId: "fat-nova",
    }));
    expect(invoices.recalcularValorTotal).toHaveBeenCalledWith("fat4");
  });

  it("cria outro mês de cartão na edição individual e popula campos opcionais", async () => {
    const raiz = gasto(1);
    serie([raiz]);
    await editar("g1", {
      escopoEdicao: "THIS_ONLY",
      competencia: mes(4),
      cartaoCreditoId: "card",
      descricao: "Alterado",
      tipo: "receita",
      naoCompartilhar: true,
      valor: 50,
      observacao: "obs",
      categoriaId: "cat2",
      status: "pago",
    });
    expect(g.criarGastoUsuarioLogado).toHaveBeenCalledWith(expect.objectContaining({
      competencia: mes(4),
      descricao: "Alterado",
      status: "pago",
      faturaCartaoId: "fat-nova",
      recorrenciaPaiId: "g1",
    }));
    expect(invoices.recalcularValorTotal).toHaveBeenCalledWith("fat-nova");
  });

  it.each([
    [{ competencia: null, dataVencimento: mes(2) }, {}, mes(2)],
    [{ competencia: null, dataVencimento: null, dataInicioRecorrencia: null }, {}, null],
  ])("usa alternativas de data na edição individual %#", async (campos, extra, esperado) => {
    const base = gasto(1, { recorrenciaPaiId: null, ...campos });
    serie([base]);
    await editar("g1", { escopoEdicao: "THIS_ONLY", ...extra });
    const salvoEdit = g.atualizarGasto.mock.calls[0] ?? g.criarGastoUsuarioLogado.mock.calls[0];
    expect(salvoEdit).toBeDefined();
    if (esperado) {
      const payload = g.atualizarGasto.mock.calls[0]?.[1] ?? g.criarGastoUsuarioLogado.mock.calls[0][0];
      expect(payload.competencia).toEqual(esperado);
    }
  });

  it("recusa edição quando a raiz da série não existe", async () => {
    g.buscarGastoPorId.mockImplementation(async (id: string) => id === "g2" ? gasto(2) : null);
    await expect(editar("g2", { valor: 10 })).rejects.toMatchObject({ statusCode: 404 });
  });

  it.each([
    [{ status: "pago" }, true],
    [{ status: "pago", dataPagamento: mes(2) }, false],
    [{ status: "pendente" }, false],
  ])("edição em série de cartão preserva tombstones e encerra meses posteriores %#", async (data, comCartao) => {
    const raiz = gasto(1, {
      dataFimRecorrencia: mes(6),
      faturaCartaoId: comCartao ? "fat1" : null,
    });
    const itens = [
      raiz,
      gasto(2, { faturaCartaoId: comCartao ? "fat2" : null }),
      gasto(5, { faturaCartaoId: "fat5" }),
      gasto(6),
    ];
    serie(itens);
    g.listarGastosExcluidosDaSerieRecorrente.mockResolvedValue([gasto(3)]);
    await editar("g1", {
      escopoEdicao: "ALL_SERIES",
      dataFimRecorrencia: mes(4),
      ...(comCartao ? { cartaoCreditoId: "card" } : {}),
      ...data,
    });
    expect(g.criarGastoUsuarioLogado.mock.calls.map((c) => c[0].competencia)).toEqual([mes(4)]);
    expect(g.deletarGasto).toHaveBeenCalledWith("g5");
    expect(g.deletarGasto).toHaveBeenCalledWith("g6");
    expect(invoices.recalcularValorTotal).toHaveBeenCalledWith("fat5");
  });

  it("atualiza data final de meses anteriores na edição deste mês em diante", async () => {
    const itens = [
      gasto(1),
      gasto(2, { dataInicioRecorrencia: null }),
      gasto(4),
    ];
    serie(itens, itens[1]);
    g.buscarGastoPorId.mockImplementation(async (id: string) => itens.find((x) => x.id === id));
    await editar("g2", {
      escopoEdicao: "THIS_AND_FUTURE",
      dataFimRecorrencia: mes(3),
      observacao: "alterada",
    });
    expect(g.atualizarGasto).toHaveBeenCalledWith("g1", { dataFimRecorrencia: mes(3) });
  });

  it.each([
    [{ dataVencimento: null }, {}, "A data de vencimento e obrigatoria"],
    [{}, { dataFimRecorrencia: new Date(Date.UTC(2026, 0, 1)) }, "A data final da recorrencia"],
  ])("recusa edição em série inválida %#", async (campos, data, mensagem) => {
    serie([gasto(1, campos)]);
    await expect(editar("g1", { escopoEdicao: "ALL_SERIES", ...data })).rejects.toThrow(mensagem);
  });

  it.each([true, false])("usa datas alternativas em série sem início definido (toda a série: %s)", async (allSeries) => {
    const base = gasto(2, { dataInicioRecorrencia: null });
    serie([base]);
    await (gastoService as any).sincronizarSerieRecorrente(
      base,
      { valor: 120 },
      { ...base },
      null,
      allSeries,
    );
    expect(g.atualizarGasto).toHaveBeenCalledWith("g2", expect.objectContaining({
      valor: 120,
      dataInicioRecorrencia: base.dataVencimento,
    }));
  });

  it.each([true, false])("edita série sem nenhuma data inicial disponível (toda a série: %s)", async (allSeries) => {
    const base = gasto(2, { dataInicioRecorrencia: null, dataVencimento: null });
    serie([base]);
    await (gastoService as any).sincronizarSerieRecorrente(
      base,
      { valor: 120, dataVencimento: mes(2) },
      base,
      null,
      allSeries,
    );
    expect(g.atualizarGasto).toHaveBeenCalledWith("g2", expect.objectContaining({
      valor: 120,
      dataInicioRecorrencia: null,
    }));
  });

  describe("geração mensal e faturas", () => {
    it("não gera novamente mês excluído e gera apenas os meses permitidos", async () => {
      g.listarModelosRecorrentesAtivosPorResponsaveis.mockResolvedValue([
        gasto(1, { id: "excluida", recorrenciaPaiId: "excluida", cartaoCreditoId: "card" }),
        gasto(1, { id: "ativa", recorrenciaPaiId: "ativa", cartaoCreditoId: "card", observacao: "obs" }),
      ]);
      g.buscarGastoGeradoPorRecorrencia.mockImplementation(async (id: string) =>
        id === "excluida" ? { id: "tomb", deletedAt: mes(2) } : null,
      );
      await gastoService.gerarGastosRecorrentesPorPeriodo("ana", mes(3), mes(3), true);
      expect(g.criarGastoUsuarioLogado).toHaveBeenCalledTimes(1);
      expect(g.criarGastoUsuarioLogado).toHaveBeenCalledWith(expect.objectContaining({
        recorrenciaPaiId: "ativa",
        faturaCartaoId: "fat-nova",
      }));
      expect(invoices.recalcularValorTotal).toHaveBeenCalledWith("fat-nova");
    });

    it.each([
      [{ status: 409 }],
      [{ statusCode: 409 }],
      [{ code: "P2002" }],
      [{ cause: { code: "P2002" } }],
      [new Error("Registro ja existe.")],
    ])("ignora conflito de geração mensal %j", async (erro) => {
      g.listarModelosRecorrentesAtivosPorResponsaveis.mockResolvedValue([
        gasto(1, { dataInicioRecorrencia: null }),
      ]);
      g.buscarGastoGeradoPorRecorrencia.mockResolvedValue(null);
      g.criarGastoUsuarioLogado.mockRejectedValueOnce(erro);
      await expect(gastoService.gerarGastosRecorrentesDoMes("ana", mes(3))).resolves.toBeUndefined();
    });

    it("pula modelos incompletos ou não elegíveis e propaga erro inesperado", async () => {
      joint.listarContasConjuntasPorUsuarioId.mockResolvedValue([
        { usuario1Id: "ana", usuario2Id: "p1" },
        { usuario1Id: "p2", usuario2Id: "ana" },
      ]);
      g.listarModelosRecorrentesAtivosPorResponsaveis.mockResolvedValue([
        gasto(1, { id: "sem-venc", dataVencimento: null, cartaoCreditoId: "card" }),
        gasto(1, { id: "sem-cartao" }),
        gasto(5, { id: "futuro", cartaoCreditoId: "card" }),
        gasto(1, { id: "cartao-ausente", cartaoCreditoId: "ausente" }),
      ]);
      cards.buscarCartaoCreditoPorId.mockResolvedValue(null);
      g.buscarGastoGeradoPorRecorrencia.mockResolvedValue(null);
      g.criarGastoUsuarioLogado.mockRejectedValueOnce(new Error("erro inesperado"));
      await expect(gastoService.gerarGastosRecorrentesDoMes("ana", mes(3), true)).rejects.toThrow("erro inesperado");
      expect(g.criarGastoUsuarioLogado).toHaveBeenCalledTimes(1);
      expect(g.listarModelosRecorrentesAtivosPorResponsaveis).toHaveBeenCalledWith(
        ["ana", "p1", "p2"], mes(3), mes(4),
      );

      g.listarModelosRecorrentesAtivosPorResponsaveis.mockResolvedValue([]);
      await expect(gastoService.gerarGastosRecorrentesDoMes("ana")).resolves.toBeUndefined();
    });

    it.each([
      ["2027-03-01T12:00:00Z", true],
      ["invalido", false],
    ])("interpreta data alternativa %s no filtro da listagem", async (data, valido) => {
      users.listarUsuarioPorId.mockResolvedValue({ id: "ana" });
      g.listarGastosPorResponsavelId.mockResolvedValue([
        gasto(1, { competencia: null, dataVencimento: new Date(Date.UTC(2027, 2, 2)) }),
      ]);
      r.listarRecorrenciasAtivasNoPeriodo.mockResolvedValue([]);
      g.listarCompetenciasExcluidasPorSeries.mockResolvedValue({});
      const resultado = await gastoService.listarGastosPorResponsavelId("ana", { de: data, ate: "2027-03-31" });
      expect(resultado).toHaveLength(1);
      expect(r.listarRecorrenciasAtivasNoPeriodo.mock.calls.length).toBe(valido ? 1 : 0);
    });
  });

  describe("exclusão legada sem escopo", () => {
    it("mantém exclusão da série quando a regra existe e recalcula faturas", async () => {
      const a = gasto(1, { recorrenciaId: REC });
      const b = gasto(2, { recorrenciaId: REC, faturaCartaoId: "fat2" });
      const c = gasto(3, { recorrenciaId: REC });
      serie([a, b, c], a);
      r.deletarRecorrencia.mockResolvedValue(undefined);
      await gastoService.deletarGasto("g1", "ana");
      expect(g.deletarGasto.mock.calls.map((x) => x[0])).toEqual(["g1", "g2", "g3"]);
      expect(invoices.recalcularValorTotal).toHaveBeenCalledWith("fat2");
    });

    it("mantém comportamento legado quando não existe regra na tabela Recorrencia", async () => {
      const a = gasto(1);
      const b = gasto(2);
      serie([a, b], b);
      r.deletarRecorrencia.mockRejectedValue(new Error("Regra nao encontrada"));
      await expect(gastoService.deletarGasto("g2", "ana")).resolves.toEqual({
        message: "Gasto marcado como excluido com sucesso.",
      });
      expect(g.deletarGasto.mock.calls.map((x) => x[0])).toEqual(["g2"]);
    });

    it("recusa exclusão virtual legada por outro usuário", async () => {
      await expect(gastoService.deletarGasto(virtual("2027-03"), "parceiro")).rejects.toMatchObject({ statusCode: 403 });
      expect(g.deletarGasto).not.toHaveBeenCalled();
    });
  });
});
