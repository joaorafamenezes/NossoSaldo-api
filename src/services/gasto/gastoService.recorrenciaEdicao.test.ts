import { gastoService } from "./gastoService";
import { gastoRepository } from "../../repositories/gasto/gastoRepository";
import { recorrenciaRepository } from "../../repositories/recorrencia/recorrenciaRepository";
import { cartaoCreditoRepository } from "../../repositories/cartaoCredito/cartaoCreditoRepository";
import { faturaCartaoRepository } from "../../repositories/faturaCartao/faturaCartaoRepository";

jest.mock("../../repositories/gasto/gastoRepository", () => ({
  gastoRepository: {
    buscarGastoPorId: jest.fn(),
    atualizarGasto: jest.fn(),
    deletarGasto: jest.fn(),
    criarGastoUsuarioLogado: jest.fn(),
    listarGastosDaSerieRecorrente: jest.fn(),
    calcularDataVencimentoRecorrente: jest.fn((orig: Date, comp: Date) => {
      const dia = orig.getUTCDate();
      const ultimoDia = new Date(Date.UTC(comp.getUTCFullYear(), comp.getUTCMonth() + 1, 0)).getUTCDate();
      return new Date(Date.UTC(comp.getUTCFullYear(), comp.getUTCMonth(), Math.min(dia, ultimoDia)));
    }),
  },
}));

jest.mock("../../repositories/recorrencia/recorrenciaRepository", () => ({
  recorrenciaRepository: {
    buscarRecorrenciaPorId: jest.fn(),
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

describe("GastoService - Edicao de ocorrencia unica e escopos de recorrencia", () => {
  const userId = "user-1";
  const catId = "cat-luz";
  const raizId = "gasto-raiz-jan";
  const recorrenciaUuid = "11111111-2222-3333-4444-555555555555";

  const makeRaizPaga = () => ({
    id: raizId,
    descricao: "Conta de Luz",
    tipo: "despesa",
    status: "pago",
    origemLancamento: "recorrente",
    numeroParcelas: 1,
    naoCompartilhar: false,
    valor: 200,
    competencia: new Date("2027-01-01T00:00:00.000Z"),
    dataVencimento: new Date("2027-01-10T00:00:00.000Z"),
    dataPagamento: new Date("2027-01-10T00:00:00.000Z"),
    observacao: null,
    categoriaId: catId,
    responsavelId: userId,
    cartaoCreditoId: null,
    faturaCartaoId: null,
    recorrenciaPaiId: raizId,
    dataInicioRecorrencia: new Date("2027-01-10T00:00:00.000Z"),
    dataFimRecorrencia: new Date("2027-12-10T00:00:00.000Z"),
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("BDD-04 / CA-05, CA-06, CA-09: THIS_ONLY em mes futuro sem registro proprio deve criar apenas marco pendente sem herdar pago da raiz", async () => {
    const raiz = makeRaizPaga();
    (gastoRepository.buscarGastoPorId as jest.Mock).mockResolvedValue(raiz);
    (gastoRepository.listarGastosDaSerieRecorrente as jest.Mock).mockResolvedValue([raiz]);
    (gastoRepository.criarGastoUsuarioLogado as jest.Mock).mockImplementation(async (payload) => ({
      id: "gasto-mar-novo",
      ...payload,
    }));

    const resultado = await gastoService.atualizarGasto(
      raizId,
      {
        valor: 150,
        escopoEdicao: "THIS_ONLY",
        targetCompetencia: "2027-03",
        dataVencimento: new Date("2027-03-10T00:00:00.000Z"),
        competencia: new Date("2027-03-01T00:00:00.000Z"),
      },
      userId,
    );

    expect(gastoRepository.atualizarGasto).not.toHaveBeenCalled();
    expect(gastoRepository.criarGastoUsuarioLogado).toHaveBeenCalledTimes(1);
    expect(gastoRepository.criarGastoUsuarioLogado).toHaveBeenCalledWith(
      expect.objectContaining({
        valor: 150,
        status: "pendente",
        dataPagamento: null,
        recorrenciaPaiId: raizId,
        competencia: new Date("2027-03-01T00:00:00.000Z"),
        dataVencimento: new Date("2027-03-10T00:00:00.000Z"),
      }),
    );
    expect(resultado?.status).toBe("pendente");
  });

  it("BDD-05 / CA-05, CA-09: THIS_ONLY em mes que ja tem registro proprio preserva status e dataPagamento existentes quando nao alterados", async () => {
    const raiz = makeRaizPaga();
    const marcoPago = {
      ...raiz,
      id: "gasto-mar",
      status: "pago",
      competencia: new Date("2027-03-01T00:00:00.000Z"),
      dataVencimento: new Date("2027-03-10T00:00:00.000Z"),
      dataPagamento: new Date("2027-03-08T00:00:00.000Z"),
    };

    (gastoRepository.buscarGastoPorId as jest.Mock).mockResolvedValue(marcoPago);
    (gastoRepository.listarGastosDaSerieRecorrente as jest.Mock).mockResolvedValue([raiz, marcoPago]);
    (gastoRepository.atualizarGasto as jest.Mock).mockImplementation(async (id, payload) => ({ id, ...payload }));

    await gastoService.atualizarGasto(
      "gasto-mar",
      {
        valor: 150,
        escopoEdicao: "THIS_ONLY",
        targetCompetencia: "2027-03",
      },
      userId,
    );

    expect(gastoRepository.atualizarGasto).toHaveBeenCalledWith(
      "gasto-mar",
      expect.objectContaining({
        valor: 150,
        status: "pago",
        dataPagamento: new Date("2027-03-08T00:00:00.000Z"),
      }),
    );
  });

  it("BDD-06, BDD-09, BDD-10 / CA-07, CA-09, CA-15: THIS_AND_FUTURE a partir de marco preserva jan/fev em 200, deixa marco pendente, atualiza jun (antes 170) e preserva maio pago", async () => {
    const raiz = makeRaizPaga();
    const maioPago = {
      ...raiz,
      id: "gasto-mai",
      status: "pago",
      valor: 200,
      competencia: new Date("2027-05-01T00:00:00.000Z"),
      dataVencimento: new Date("2027-05-10T00:00:00.000Z"),
      dataPagamento: new Date("2027-05-08T00:00:00.000Z"),
    };
    const junhoEditado = {
      ...raiz,
      id: "gasto-jun",
      status: "pendente",
      valor: 170,
      competencia: new Date("2027-06-01T00:00:00.000Z"),
      dataVencimento: new Date("2027-06-10T00:00:00.000Z"),
      dataPagamento: null,
    };

    const criados: any[] = [];
    const atualizados: Array<{ id: string; data: any }> = [];

    (gastoRepository.buscarGastoPorId as jest.Mock).mockResolvedValue(raiz);
    (gastoRepository.listarGastosDaSerieRecorrente as jest.Mock)
      .mockResolvedValueOnce([raiz, maioPago, junhoEditado])
      .mockImplementation(async () => [raiz, maioPago, junhoEditado, ...criados]);
    (gastoRepository.criarGastoUsuarioLogado as jest.Mock).mockImplementation(async (payload) => {
      const novo = { id: `novo-${criados.length + 1}`, ...payload };
      criados.push(novo);
      return novo;
    });
    (gastoRepository.atualizarGasto as jest.Mock).mockImplementation(async (id, payload) => {
      atualizados.push({ id, data: payload });
      return { id, ...payload };
    });

    await gastoService.atualizarGasto(
      raizId,
      {
        valor: 150,
        escopoEdicao: "THIS_AND_FUTURE",
        targetCompetencia: "2027-03",
        dataVencimento: new Date("2027-03-10T00:00:00.000Z"),
      },
      userId,
    );

    // Janeiro preservado em 200 e pago
    const janCopia = criados.find((c) => new Date(c.competencia).toISOString().startsWith("2027-01"));
    expect(janCopia).toBeDefined();
    expect(janCopia.valor).toBe(200);
    expect(janCopia.status).toBe("pago");
    expect(janCopia.dataPagamento).toEqual(new Date("2027-01-10T00:00:00.000Z"));

    // Fevereiro preservado em 200 e pendente
    const fevCopia = criados.find((c) => new Date(c.competencia).toISOString().startsWith("2027-02"));
    expect(fevCopia).toBeDefined();
    expect(fevCopia.valor).toBe(200);
    expect(fevCopia.status).toBe("pendente");
    expect(fevCopia.dataPagamento ?? null).toBeNull();

    // Marco (reaproveitando raiz) fica 150 e PENDENTE (nao herda pago de janeiro)
    const marcoUpdate = atualizados.find((u) => u.id === raizId);
    expect(marcoUpdate).toBeDefined();
    expect(marcoUpdate?.data.valor).toBe(150);
    expect(marcoUpdate?.data.status).toBe("pendente");
    expect(marcoUpdate?.data.dataPagamento).toBeNull();

    // Maio pago fica com valor 150 e NAO altera status nem dataPagamento
    const maioUpdate = atualizados.find((u) => u.id === "gasto-mai");
    expect(maioUpdate).toBeDefined();
    expect(maioUpdate?.data.valor).toBe(150);
    expect(maioUpdate?.data.status).toBeUndefined();
    expect(maioUpdate?.data.dataPagamento).toBeUndefined();

    // Junho (antes 170) passa a valer 150
    const junUpdate = atualizados.find((u) => u.id === "gasto-jun");
    expect(junUpdate).toBeDefined();
    expect(junUpdate?.data.valor).toBe(150);
  });

  it("BDD-07 / CA-08, CA-09: ALL_SERIES atualiza todos os meses para 150 sem alterar status pago de janeiro", async () => {
    const raiz = makeRaizPaga();
    const atualizados: Array<{ id: string; data: any }> = [];

    (gastoRepository.buscarGastoPorId as jest.Mock).mockResolvedValue(raiz);
    (gastoRepository.listarGastosDaSerieRecorrente as jest.Mock).mockResolvedValue([raiz]);
    (gastoRepository.atualizarGasto as jest.Mock).mockImplementation(async (id, payload) => {
      atualizados.push({ id, data: payload });
      return { id, ...payload };
    });
    (gastoRepository.criarGastoUsuarioLogado as jest.Mock).mockImplementation(async (payload) => ({
      id: "novo",
      ...payload,
    }));

    await gastoService.atualizarGasto(
      raizId,
      {
        valor: 150,
        status: "pendente",
        escopoEdicao: "ALL_SERIES",
        targetCompetencia: "2027-03",
        dataVencimento: new Date("2027-03-10T00:00:00.000Z"),
      },
      userId,
    );

    const janUpdate = atualizados.find((u) => u.id === raizId);
    expect(janUpdate).toBeDefined();
    expect(janUpdate?.data.valor).toBe(150);
    expect(janUpdate?.data.status).toBeUndefined();
    expect(janUpdate?.data.dataPagamento).toBeUndefined();
  });

  it("BDD-11 / CA-11: edicao de ocorrencia virtual com THIS_ONLY materializa apenas o mes selecionado sem erro", async () => {
    const recorrencia = {
      id: recorrenciaUuid,
      descricao: "Conta de Luz",
      tipo: "despesa",
      valor: 200,
      diaVencimento: 10,
      dataInicio: new Date("2027-01-10T00:00:00.000Z"),
      dataFim: new Date("2027-12-10T00:00:00.000Z"),
      naoCompartilhar: false,
      observacao: null,
      categoriaId: catId,
      responsavelId: userId,
      cartaoCreditoId: null,
    };

    (recorrenciaRepository.buscarRecorrenciaPorId as jest.Mock).mockResolvedValue(recorrencia);
    (gastoRepository.listarGastosDaSerieRecorrente as jest.Mock).mockResolvedValue([]);
    (gastoRepository.criarGastoUsuarioLogado as jest.Mock).mockImplementation(async (payload) => ({
      id: "gasto-materializado-mar",
      ...payload,
    }));

    const resultado = await gastoService.atualizarGasto(
      `virtual-${recorrenciaUuid}-2027-03`,
      {
        valor: 150,
        escopoEdicao: "THIS_ONLY",
        targetCompetencia: "2027-03",
      },
      userId,
    );

    expect(recorrenciaRepository.atualizarRecorrencia).not.toHaveBeenCalled();
    expect(gastoRepository.criarGastoUsuarioLogado).toHaveBeenCalledWith(
      expect.objectContaining({
        recorrenciaId: recorrenciaUuid,
        valor: 150,
        status: "pendente",
        dataPagamento: null,
        competencia: new Date("2027-03-01T00:00:00.000Z"),
      }),
    );
    expect(resultado?.id).toBe("gasto-materializado-mar");
  });

  it("BDD-11 / CA-11: edicao de ocorrencia virtual com THIS_AND_FUTURE preserva meses anteriores e atualiza regra para futuros", async () => {
    const recorrencia = {
      id: recorrenciaUuid,
      descricao: "Conta de Luz",
      tipo: "despesa",
      valor: 200,
      diaVencimento: 10,
      dataInicio: new Date("2027-01-10T00:00:00.000Z"),
      dataFim: new Date("2027-12-10T00:00:00.000Z"),
      naoCompartilhar: false,
      observacao: null,
      categoriaId: catId,
      responsavelId: userId,
      cartaoCreditoId: null,
    };

    const janFisico = {
      id: "gasto-jan-fisico",
      descricao: "Conta de Luz",
      tipo: "despesa",
      status: "pago",
      valor: 200,
      competencia: new Date("2027-01-01T00:00:00.000Z"),
      dataVencimento: new Date("2027-01-10T00:00:00.000Z"),
      dataPagamento: new Date("2027-01-10T00:00:00.000Z"),
      recorrenciaId: recorrenciaUuid,
    };
    const maiFisico = {
      id: "gasto-mai-fisico",
      descricao: "Conta de Luz",
      tipo: "despesa",
      status: "pago",
      valor: 200,
      competencia: new Date("2027-05-01T00:00:00.000Z"),
      dataVencimento: new Date("2027-05-10T00:00:00.000Z"),
      dataPagamento: new Date("2027-05-08T00:00:00.000Z"),
      recorrenciaId: recorrenciaUuid,
    };

    const criados: any[] = [];
    const atualizados: Array<{ id: string; data: any }> = [];

    (recorrenciaRepository.buscarRecorrenciaPorId as jest.Mock).mockResolvedValue(recorrencia);
    (recorrenciaRepository.atualizarRecorrencia as jest.Mock).mockResolvedValue({ ...recorrencia, valor: 150 });
    (gastoRepository.listarGastosDaSerieRecorrente as jest.Mock).mockResolvedValue([janFisico, maiFisico]);
    (gastoRepository.criarGastoUsuarioLogado as jest.Mock).mockImplementation(async (payload) => {
      const novo = { id: `novo-${criados.length + 1}`, ...payload };
      criados.push(novo);
      return novo;
    });
    (gastoRepository.atualizarGasto as jest.Mock).mockImplementation(async (id, payload) => {
      atualizados.push({ id, data: payload });
      return { id, ...payload };
    });

    await gastoService.atualizarGasto(
      `virtual-${recorrenciaUuid}-2027-03`,
      {
        valor: 150,
        escopoEdicao: "THIS_AND_FUTURE",
        targetCompetencia: "2027-03",
      },
      userId,
    );

    // Fevereiro materializado com valor antigo 200
    const fevCriado = criados.find((c) => new Date(c.competencia).toISOString().startsWith("2027-02"));
    expect(fevCriado).toBeDefined();
    expect(fevCriado.valor).toBe(200);
    expect(fevCriado.status).toBe("pendente");

    // Regra Recorrencia atualizada para 150
    expect(recorrenciaRepository.atualizarRecorrencia).toHaveBeenCalledWith(
      recorrenciaUuid,
      expect.objectContaining({ valor: 150 }),
    );

    // Maio fisico pago atualizado para 150 sem alterar status/dataPagamento
    const maiUpdate = atualizados.find((u) => u.id === "gasto-mai-fisico");
    expect(maiUpdate).toBeDefined();
    expect(maiUpdate?.data.valor).toBe(150);
    expect(maiUpdate?.data.status).toBeUndefined();
    expect(maiUpdate?.data.dataPagamento).toBeUndefined();

    // Janeiro fisico NAO foi alterado
    expect(atualizados.find((u) => u.id === "gasto-jan-fisico")).toBeUndefined();
  });

  it("BDD-11 / CA-11: edicao de ocorrencia virtual com ALL_SERIES atualiza regra e todos os gastos fisicos preservando status", async () => {
    const recorrencia = {
      id: recorrenciaUuid,
      descricao: "Conta de Luz",
      tipo: "despesa",
      valor: 200,
      diaVencimento: 10,
      dataInicio: new Date("2027-01-10T00:00:00.000Z"),
      dataFim: new Date("2027-12-10T00:00:00.000Z"),
      naoCompartilhar: false,
      observacao: null,
      categoriaId: catId,
      responsavelId: userId,
      cartaoCreditoId: null,
    };
    const janFisico = {
      id: "gasto-jan-fisico",
      status: "pago",
      valor: 200,
      competencia: new Date("2027-01-01T00:00:00.000Z"),
      dataVencimento: new Date("2027-01-10T00:00:00.000Z"),
      dataPagamento: new Date("2027-01-10T00:00:00.000Z"),
      recorrenciaId: recorrenciaUuid,
    };

    const atualizados: Array<{ id: string; data: any }> = [];
    (recorrenciaRepository.buscarRecorrenciaPorId as jest.Mock).mockResolvedValue(recorrencia);
    (recorrenciaRepository.atualizarRecorrencia as jest.Mock).mockResolvedValue({ ...recorrencia, valor: 150 });
    (gastoRepository.listarGastosDaSerieRecorrente as jest.Mock).mockResolvedValue([janFisico]);
    (gastoRepository.atualizarGasto as jest.Mock).mockImplementation(async (id, payload) => {
      atualizados.push({ id, data: payload });
      return { id, ...payload };
    });

    await gastoService.atualizarGasto(
      `virtual-${recorrenciaUuid}-2027-03`,
      {
        valor: 150,
        escopoEdicao: "ALL_SERIES",
        targetCompetencia: "2027-03",
      },
      userId,
    );

    expect(recorrenciaRepository.atualizarRecorrencia).toHaveBeenCalledWith(
      recorrenciaUuid,
      expect.objectContaining({ valor: 150 }),
    );
    expect(atualizados).toHaveLength(1);
    expect(atualizados[0].id).toBe("gasto-jan-fisico");
    expect(atualizados[0].data.valor).toBe(150);
    expect(atualizados[0].data.status).toBeUndefined();
    expect(atualizados[0].data.dataPagamento).toBeUndefined();
  });
  it("CA-11: edicao de ocorrencia virtual inexistente retorna 404 e de outro usuario retorna 403", async () => {
    (recorrenciaRepository.buscarRecorrenciaPorId as jest.Mock).mockResolvedValueOnce(null);
    await expect(
      gastoService.atualizarGasto(`virtual-${recorrenciaUuid}-2027-03`, { valor: 150, escopoEdicao: "THIS_ONLY" }, userId),
    ).rejects.toMatchObject({ status: 404 });

    (recorrenciaRepository.buscarRecorrenciaPorId as jest.Mock).mockResolvedValueOnce({
      id: recorrenciaUuid,
      responsavelId: "outro-usuario",
    });
    await expect(
      gastoService.atualizarGasto(`virtual-${recorrenciaUuid}-2027-03`, { valor: 150, escopoEdicao: "THIS_ONLY" }, userId),
    ).rejects.toMatchObject({ status: 403 });
  });
  describe("BUG-01: constraint unica (recorrenciaPaiId, competencia) em THIS_AND_FUTURE com e sem dataFimRecorrencia", () => {
    const createInMemoryUniqueSeriesRepo = (initialRows: any[]) => {
      const rows = initialRows.map((r) => ({ ...r }));
      const keyOf = (r: any) => {
        if (!r.recorrenciaPaiId || !r.competencia) return null;
        const d = new Date(r.competencia);
        return `${r.recorrenciaPaiId}::${d.toISOString()}`;
      };

      (gastoRepository.buscarGastoPorId as jest.Mock).mockImplementation(async (id: string) => {
        const found = rows.find((r) => r.id === id);
        return found ? { ...found } : null;
      });
      (gastoRepository.listarGastosDaSerieRecorrente as jest.Mock).mockImplementation(async (paiId: string) =>
        rows
          .filter((r) => r.recorrenciaPaiId === paiId || r.recorrenciaId === paiId)
          .sort((a, b) => new Date(a.competencia).getTime() - new Date(b.competencia).getTime())
          .map((r) => ({ ...r })),
      );
      (gastoRepository.criarGastoUsuarioLogado as jest.Mock).mockImplementation(async (payload: any) => {
        const candidate = { id: `row-${rows.length + 1}`, ...payload };
        const key = keyOf(candidate);
        if (key && rows.some((r) => keyOf(r) === key)) {
          const err: any = new Error("Registro ja existe.");
          err.status = 409;
          err.code = "P2002";
          throw err;
        }
        rows.push(candidate);
        return { ...candidate };
      });
      (gastoRepository.atualizarGasto as jest.Mock).mockImplementation(async (id: string, payload: any) => {
        const idx = rows.findIndex((r) => r.id === id);
        if (idx === -1) throw new Error("Not found");
        const updated = { ...rows[idx], ...payload };
        const key = keyOf(updated);
        if (key && rows.some((r, i) => i !== idx && keyOf(r) === key)) {
          const err: any = new Error("Registro ja existe.");
          err.status = 409;
          err.code = "P2002";
          throw err;
        }
        rows[idx] = updated;
        return { ...updated };
      });

      return rows;
    };

    const makeSerieComTermino = () => {
      const meses = [];
      for (let m = 1; m <= 12; m++) {
        const mm = String(m).padStart(2, "0");
        meses.push({
          id: m === 1 ? raizId : `gasto-2027-${mm}`,
          descricao: "Conta de Luz",
          tipo: "despesa",
          status: m === 1 ? "pago" : "pendente",
          origemLancamento: "recorrente",
          numeroParcelas: 1,
          naoCompartilhar: false,
          valor: 200,
          competencia: new Date(`2027-${mm}-01T00:00:00.000Z`),
          dataVencimento: new Date(`2027-${mm}-10T00:00:00.000Z`),
          dataPagamento: m === 1 ? new Date("2027-01-12T00:00:00.000Z") : null,
          observacao: null,
          categoriaId: catId,
          responsavelId: userId,
          cartaoCreditoId: null,
          faturaCartaoId: null,
          recorrenciaPaiId: raizId,
          dataInicioRecorrencia: new Date("2027-01-10T00:00:00.000Z"),
          dataFimRecorrencia: new Date("2027-12-10T00:00:00.000Z"),
        });
      }
      return meses;
    };

    it("BDD-06, BDD-09, BDD-10 / CA-07, CA-15: THIS_AND_FUTURE em serie com dataFimRecorrencia (jan-dez/2027) nao viola unique key e atualiza somente marco em diante", async () => {
      const serie = makeSerieComTermino();
      // Maio ja pago em 08/05/2027 e Junho alterado individualmente para 170
      serie[4].status = "pago";
      serie[4].dataPagamento = new Date("2027-05-08T00:00:00.000Z");
      serie[5].valor = 170;

      const rows = createInMemoryUniqueSeriesRepo(serie);

      await gastoService.atualizarGasto(
        "gasto-2027-03",
        {
          valor: 150,
          escopoEdicao: "THIS_AND_FUTURE",
          targetCompetencia: "2027-03",
          dataVencimento: new Date("2027-03-10T00:00:00.000Z"),
        },
        userId,
      );

      expect(rows).toHaveLength(12);
      const byMonth = (mm: string) => rows.find((r) => new Date(r.competencia).toISOString().startsWith(`2027-${mm}`));

      // Jan e Fev permanecem 200 (Jan pago em 12/01)
      expect(byMonth("01").valor).toBe(200);
      expect(byMonth("01").status).toBe("pago");
      expect(byMonth("01").dataPagamento).toEqual(new Date("2027-01-12T00:00:00.000Z"));
      expect(byMonth("02").valor).toBe(200);
      expect(byMonth("02").status).toBe("pendente");

      // Mar..Dez passam a 150; Maio continua pago em 08/05; Junho (antes 170) passa a 150
      for (let m = 3; m <= 12; m++) {
        const mm = String(m).padStart(2, "0");
        expect(byMonth(mm).valor).toBe(150);
      }
      expect(byMonth("03").status).toBe("pendente");
      expect(byMonth("05").status).toBe("pago");
      expect(byMonth("05").dataPagamento).toEqual(new Date("2027-05-08T00:00:00.000Z"));
    });

    it("BDD-08 / CA-10: THIS_ONLY em marco seguido de THIS_AND_FUTURE em fevereiro na serie com dataFimRecorrencia funciona sem 409", async () => {
      const rows = createInMemoryUniqueSeriesRepo(makeSerieComTermino());

      await gastoService.atualizarGasto(
        "gasto-2027-03",
        { valor: 150, escopoEdicao: "THIS_ONLY", targetCompetencia: "2027-03" },
        userId,
      );

      await gastoService.atualizarGasto(
        "gasto-2027-02",
        { valor: 180, escopoEdicao: "THIS_AND_FUTURE", targetCompetencia: "2027-02" },
        userId,
      );

      const byMonth = (mm: string) => rows.find((r) => new Date(r.competencia).toISOString().startsWith(`2027-${mm}`));
      expect(byMonth("01").valor).toBe(200);
      expect(byMonth("01").status).toBe("pago");
      expect(byMonth("02").valor).toBe(180);
      expect(byMonth("03").valor).toBe(180);
      expect(byMonth("12").valor).toBe(180);
    });

    it("CA-07, CA-09: THIS_AND_FUTURE em serie continua (sem dataFimRecorrencia) move raiz antes de copiar historico sem violar unique key", async () => {
      const raizContinua = {
        ...makeRaizPaga(),
        dataFimRecorrencia: null,
      };
      const rows = createInMemoryUniqueSeriesRepo([raizContinua]);

      await gastoService.atualizarGasto(
        raizId,
        {
          valor: 150,
          escopoEdicao: "THIS_AND_FUTURE",
          targetCompetencia: "2027-03",
          dataVencimento: new Date("2027-03-10T00:00:00.000Z"),
        },
        userId,
      );

      const byMonth = (mm: string) => rows.find((r) => new Date(r.competencia).toISOString().startsWith(`2027-${mm}`));
      expect(byMonth("01").valor).toBe(200);
      expect(byMonth("01").status).toBe("pago");
      expect(byMonth("01").dataPagamento).toEqual(new Date("2027-01-10T00:00:00.000Z"));
      expect(byMonth("02").valor).toBe(200);
      expect(byMonth("02").status).toBe("pendente");
      expect(byMonth("03").valor).toBe(150);
      expect(byMonth("03").status).toBe("pendente");
      expect(byMonth("03").dataPagamento).toBeNull();
    });
  });
});
