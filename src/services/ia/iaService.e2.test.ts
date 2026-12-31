import createHttpError from "http-errors";
import { IaService } from "./iaService";
import { financialTools } from "./iaTools";
import { IaPreviasStore, IaAuditoriaRepository } from "./iaPreviasStore";
import { logger } from "../../lib/logger";

function createMocks(overrides: Record<string, any> = {}) {
  const gastos = overrides.gastos ?? {
    listarGastosPorResponsavelId: jest.fn().mockResolvedValue([]),
    buscarGastoPorId: jest.fn().mockResolvedValue(null),
  };
  const configuracoes = overrides.configuracoes ?? {
    buscarConfiguracaoAtiva: jest.fn().mockResolvedValue({
      provedor: "openai",
      modelo: "gpt-4.1-mini",
      chaveCriptografada: "enc",
      iv: "iv",
      authTag: "tag",
    }),
    buscarPorUsuarioId: jest.fn().mockResolvedValue(null),
    salvar: jest.fn(),
    removerPorUsuarioId: jest.fn(),
  };
  const cipher = {
    encrypt: jest.fn().mockReturnValue({ value: "enc", iv: "iv", authTag: "tag" }),
    decrypt: jest.fn().mockReturnValue("sk-mock-local-secret-key"),
  };
  const conversas = overrides.conversas ?? {
    listarPorUsuarioId: jest.fn().mockResolvedValue([]),
    criar: jest.fn().mockResolvedValue({ id: "conv-1", createdAt: new Date("2026-12-30T15:00:00Z") }),
    removerPorUsuarioId: jest.fn(),
  };
  const gastoServ = overrides.gastoServ ?? {
    listarGastosPorResponsavelId: jest.fn().mockResolvedValue([]),
    detalharGastoPorId: jest.fn().mockRejectedValue(createHttpError(404, "Nao encontrado")),
    criarGastoUsuarioLogado: jest.fn().mockResolvedValue({ id: "gasto-novo", descricao: "Novo", valor: 100 }),
    atualizarGasto: jest.fn().mockResolvedValue({ id: "gasto-1", descricao: "Farmacia", valor: 90 }),
    pagarGasto: jest.fn().mockResolvedValue({ id: "gasto-1", status: "pago" }),
    reabrirGasto: jest.fn().mockResolvedValue({ id: "gasto-1", status: "pendente" }),
    pagarParcela: jest.fn().mockResolvedValue({ id: "parc-1", status: "pago" }),
    reabrirParcela: jest.fn().mockResolvedValue({ id: "parc-1", status: "pendente" }),
    deletarGasto: jest.fn().mockResolvedValue({ message: "Excluido" }),
    obterContextoExclusao: jest.fn().mockResolvedValue({
      isRecorrente: true,
      targetCompetencia: "2026-03",
      mesSelecionadoPago: false,
      isCartaoCredito: false,
      mesesFuturosPagos: [],
    }),
  };
  const categoriaServ = overrides.categoriaServ ?? {
    buscarTodasCategorias: jest.fn().mockResolvedValue([
      { id: "cat-geral", descricao: "Geral" },
      { id: "cat-moradia", descricao: "Moradia" },
    ]),
    criarCategoria: jest.fn(),
    atualizarCategoria: jest.fn(),
  };
  const cartaoServ = overrides.cartaoServ ?? {
    listarCartoesCreditoPorUsuario: jest.fn().mockResolvedValue([]),
  };
  const faturaServ = overrides.faturaServ ?? {
    listarFaturasPorUsuario: jest.fn().mockResolvedValue([]),
    buscarExtratoFatura: jest.fn().mockResolvedValue(null),
    pagarFatura: jest.fn().mockResolvedValue({ id: "fat-1", status: "paga" }),
    reabrirFatura: jest.fn().mockResolvedValue({ id: "fat-1", status: "aberta" }),
  };
  const relatorioServ = overrides.relatorioServ ?? {
    gerarRelatorioEvolucaoMensal: jest.fn().mockResolvedValue([]),
    gerarRelatorioComparativoMensal: jest.fn().mockResolvedValue({}),
    gerarRelatorioTopCategoria: jest.fn().mockResolvedValue([]),
    gerarRelatorioQuemGastaMais: jest.fn().mockResolvedValue({}),
    gerarProjecaoAnual: jest.fn().mockResolvedValue({}),
  };
  const insightsServ = overrides.insightsServ ?? {
    gerarInsightsGargalos: jest.fn().mockResolvedValue({ gargalos: [] }),
  };
  const recorrenciaServ = overrides.recorrenciaServ ?? {
    listarRecorrenciasPorUsuario: jest.fn().mockResolvedValue([]),
    buscarRecorrenciaPorId: jest.fn().mockRejectedValue(createHttpError(404, "Nao encontrada")),
    criarRecorrencia: jest.fn().mockResolvedValue({ id: "rec-1", descricao: "Aluguel", valor: 1800 }),
  };
  const contaConjuntaServ = overrides.contaConjuntaServ ?? {
    listarContasConjuntasPorUsuarioId: jest.fn().mockResolvedValue([]),
  };
  const previasStore = overrides.previasStore ?? new IaPreviasStore();
  const auditoriaRepo = overrides.auditoriaRepo ?? new IaAuditoriaRepository();

  return {
    gastos,
    configuracoes,
    cipher,
    conversas,
    gastoServ,
    categoriaServ,
    cartaoServ,
    faturaServ,
    relatorioServ,
    insightsServ,
    recorrenciaServ,
    contaConjuntaServ,
    previasStore,
    auditoriaRepo,
  };
}

function buildService(provider: any, mocks = createMocks()) {
  const service = new IaService(
    mocks.gastos,
    jest.fn().mockReturnValue(provider),
    mocks.configuracoes,
    mocks.cipher as any,
    mocks.conversas,
    mocks.gastoServ,
    mocks.categoriaServ,
    mocks.cartaoServ,
    mocks.faturaServ,
    mocks.relatorioServ,
    mocks.insightsServ,
    mocks.recorrenciaServ,
    mocks.contaConjuntaServ,
    mocks.previasStore,
    mocks.auditoriaRepo,
  );
  return { service, mocks };
}

describe("IaService - Entrega E2 (escrita com previa, confirmacao, escopos e D11-B)", () => {
  it("E2-BDD-01 e E2-BDD-02: alterar gasto gera previa com valor anterior e novo sem gravar, e confirma alterando para R$ 90", async () => {
    const farmacia = {
      id: "gasto-farmacia",
      descricao: "Farmacia",
      valor: 80,
      status: "pendente",
      tipo: "despesa",
      origemLancamento: "unico",
      dataVencimento: "2026-12-10T00:00:00.000Z",
      responsavelId: "ana",
      categoriaId: "cat-geral",
    };
    const mocks = createMocks();
    mocks.gastos.listarGastosPorResponsavelId.mockResolvedValue([farmacia]);
    mocks.gastoServ.listarGastosPorResponsavelId.mockResolvedValue([farmacia]);
    mocks.gastos.buscarGastoPorId.mockResolvedValue(farmacia);

    const provider = {
      responderComFuncoes: jest.fn(async ({ execute }) => {
        await execute("alterar_gasto", JSON.stringify({ buscaDescricao: "Farmacia", novoValor: 90 }));
        return "Preparei a previa para alterar Farmacia de R$ 80,00 para R$ 90,00. Clique em Confirmar.";
      }),
    };

    const { service } = buildService(provider, mocks);
    const res = await service.consultar("mude a farmacia para 90", "ana");

    expect(mocks.gastoServ.atualizarGasto).not.toHaveBeenCalled();
    expect(res.previas).toHaveLength(1);
    expect(res.previas[0].tipoAcao).toBe("alterar_gasto");
    expect(res.previas[0].valorAnterior).toBe(80);
    expect(res.previas[0].valor).toBe(90);

    const confirmRes = await service.confirmarAcao(res.previas[0].id, "ana");
    expect(mocks.gastoServ.atualizarGasto).toHaveBeenCalledWith(
      "gasto-farmacia",
      expect.objectContaining({ valor: 90 }),
      "ana",
    );
    expect(confirmRes.previa.status).toBe("confirmada");
    expect(confirmRes.mensagem).toContain("Farmacia");
  });

  it("E2-BDD-03: cancelar previa de exclusao mantem lancamento inalterado", async () => {
    const gasto = {
      id: "gasto-1",
      descricao: "Cinema",
      valor: 50,
      status: "pendente",
      tipo: "despesa",
      origemLancamento: "unico",
      dataVencimento: "2026-12-12T00:00:00.000Z",
      responsavelId: "ana",
    };
    const mocks = createMocks();
    mocks.gastoServ.listarGastosPorResponsavelId.mockResolvedValue([gasto]);
    mocks.gastos.buscarGastoPorId.mockResolvedValue(gasto);

    const provider = {
      responderComFuncoes: jest.fn(async ({ execute }) => {
        await execute("excluir_gasto", JSON.stringify({ gastoId: "gasto-1" }));
        return "Previa de exclusao gerada.";
      }),
    };
    const { service } = buildService(provider, mocks);
    const res = await service.consultar("exclua o cinema", "ana");
    const cancelRes = await service.cancelarAcao(res.previas[0].id, "ana");

    expect(cancelRes.previa.status).toBe("cancelada");
    expect(mocks.gastoServ.deletarGasto).not.toHaveBeenCalled();
  });

  it("E2-BDD-04: se o lancamento foi pago pela tela antes da confirmacao, recusa e pede nova previa", async () => {
    const gastoPendente = {
      id: "gasto-luz",
      descricao: "Luz",
      valor: 150,
      status: "pendente",
      tipo: "despesa",
      origemLancamento: "unico",
      dataVencimento: "2026-12-15T00:00:00.000Z",
      responsavelId: "ana",
    };
    const gastoPago = { ...gastoPendente, status: "pago", dataPagamento: "2026-12-14T00:00:00.000Z" };
    const mocks = createMocks();
    mocks.gastoServ.listarGastosPorResponsavelId.mockResolvedValue([gastoPendente]);
    mocks.gastos.buscarGastoPorId.mockResolvedValueOnce(gastoPendente).mockResolvedValueOnce(gastoPago);

    const provider = {
      responderComFuncoes: jest.fn(async ({ execute }) => {
        await execute("pagar_gasto", JSON.stringify({ gastoId: "gasto-luz" }));
        return "Previa de pagamento gerada.";
      }),
    };
    const { service } = buildService(provider, mocks);
    const res = await service.consultar("pague a luz", "ana");

    await expect(service.confirmarAcao(res.previas[0].id, "ana")).rejects.toThrow(/mudaram|nova previa/i);
    expect(mocks.gastoServ.pagarGasto).not.toHaveBeenCalled();
  });

  it("E2-BDD-05: duas exclusoes em paralelo geram duas previas individuais e nenhuma ocorre sem confirmacao", async () => {
    const g1 = { id: "g1", descricao: "Item 1", valor: 10, status: "pendente", origemLancamento: "unico", dataVencimento: "2026-12-10T00:00:00.000Z", responsavelId: "ana" };
    const g2 = { id: "g2", descricao: "Item 2", valor: 20, status: "pendente", origemLancamento: "unico", dataVencimento: "2026-12-11T00:00:00.000Z", responsavelId: "ana" };
    const mocks = createMocks();
    mocks.gastoServ.listarGastosPorResponsavelId.mockResolvedValue([g1, g2]);
    mocks.gastos.buscarGastoPorId.mockImplementation(async (id: string) => (id === "g1" ? g1 : g2));

    const provider = {
      responderComFuncoes: jest.fn(async ({ execute }) => {
        await Promise.all([
          execute("excluir_gasto", JSON.stringify({ gastoId: "g1" })),
          execute("excluir_gasto", JSON.stringify({ gastoId: "g2" })),
        ]);
        return "Duas previas geradas.";
      }),
    };
    const { service } = buildService(provider, mocks);
    const res = await service.consultar("exclua item 1 e item 2", "ana");

    expect(res.previas).toHaveLength(2);
    expect(mocks.gastoServ.deletarGasto).not.toHaveBeenCalled();
  });

  it("E2-BDD-06: Bruno nao pode confirmar previa de Ana e identificador invalido e recusado", async () => {
    const mocks = createMocks();
    const provider = {
      responderComFuncoes: jest.fn(async ({ execute }) => {
        await execute("criar_gasto", JSON.stringify({ descricao: "Cafe", valor: 15 }));
        return "Previa gerada.";
      }),
    };
    const { service } = buildService(provider, mocks);
    const res = await service.consultar("cadastre cafe de 15", "ana");

    await expect(service.confirmarAcao(res.previas[0].id, "bruno")).rejects.toThrow(/nao encontrada/i);
    await expect(service.confirmarAcao("previa-inexistente", "ana")).rejects.toThrow(/nao encontrada/i);
    expect(mocks.gastoServ.criarGastoUsuarioLogado).not.toHaveBeenCalled();
  });

  it("E2-BDD-07, E2-BDD-08, E2-BDD-09 e E2-BDD-31: recorrencia com escopos, meses pagos e ocorrencias virtuais", async () => {
    const recMarco = {
      id: "virtual-rec1-2026-03",
      descricao: "Academia",
      valor: 120,
      status: "pendente",
      origemLancamento: "recorrente",
      recorrenciaId: "rec1",
      isVirtual: true,
      competencia: "2026-03-01T00:00:00.000Z",
      dataVencimento: "2026-03-10T00:00:00.000Z",
      responsavelId: "ana",
    };
    const mocks = createMocks();
    mocks.gastoServ.listarGastosPorResponsavelId.mockResolvedValue([recMarco]);
    mocks.gastos.buscarGastoPorId.mockResolvedValue(recMarco);

    // E2-BDD-31: sem escopo nao gera previa; com THIS_AND_FUTURE e mes futuro pago pergunta PRESERVE/DELETE
    mocks.gastoServ.obterContextoExclusao.mockResolvedValue({
      isRecorrente: true,
      targetCompetencia: "2026-10",
      mesSelecionadoPago: false,
      isCartaoCredito: false,
      mesesFuturosPagos: [{ competencia: "2026-11", valor: 120, dataPagamento: "2026-11-05" }],
    });

    let semEscopoRet: any;
    let comFuturoPagoRet: any;
    const provider31 = {
      responderComFuncoes: jest.fn(async ({ execute }) => {
        semEscopoRet = await execute("excluir_gasto", JSON.stringify({ gastoId: "virtual-rec1-2026-03", targetCompetencia: "2026-10" }));
        comFuturoPagoRet = await execute("excluir_gasto", JSON.stringify({ gastoId: "virtual-rec1-2026-03", escopoExclusao: "THIS_AND_FUTURE", targetCompetencia: "2026-10" }));
        return "Qual escopo deseja?";
      }),
    };
    const { service: svc31 } = buildService(provider31, mocks);
    const res31 = await svc31.consultar("exclua a academia de outubro", "ana");
    expect(semEscopoRet.precisaEsclarecimento).toBe(true);
    expect(comFuturoPagoRet.precisaEsclarecimento).toBe(true);
    expect(comFuturoPagoRet.mesesFuturosPagos).toHaveLength(1);
    expect(res31.previas).toHaveLength(0);

    // E2-BDD-09: mes selecionado pago -> bloqueio
    mocks.gastoServ.obterContextoExclusao.mockResolvedValueOnce({
      isRecorrente: true,
      targetCompetencia: "2026-03",
      mesSelecionadoPago: true,
      isCartaoCredito: false,
      mesesFuturosPagos: [],
    });
    let mesPagoRet: any;
    const provider09 = {
      responderComFuncoes: jest.fn(async ({ execute }) => {
        mesPagoRet = await execute("excluir_gasto", JSON.stringify({ gastoId: "virtual-rec1-2026-03", escopoExclusao: "THIS_ONLY", targetCompetencia: "2026-03" }));
        return "Mes ja pago nao pode ser excluido.";
      }),
    };
    const { service: svc09 } = buildService(provider09, mocks);
    const res09 = await svc09.consultar("exclua academia paga", "ana");
    expect(mesPagoRet.erro).toMatch(/pago/i);
    expect(res09.previas).toHaveLength(0);

    // E2-BDD-07: THIS_ONLY confirma e chama deletarGasto com escopoExclusao
    mocks.gastoServ.obterContextoExclusao.mockResolvedValue({
      isRecorrente: true,
      targetCompetencia: "2026-03",
      mesSelecionadoPago: false,
      isCartaoCredito: false,
      mesesFuturosPagos: [],
    });
    const provider07 = {
      responderComFuncoes: jest.fn(async ({ execute }) => {
        await execute("excluir_gasto", JSON.stringify({ gastoId: "virtual-rec1-2026-03", escopoExclusao: "THIS_ONLY", targetCompetencia: "2026-03" }));
        return "Previa THIS_ONLY.";
      }),
    };
    const { service: svc07 } = buildService(provider07, mocks);
    const res07 = await svc07.consultar("exclua somente marco da academia", "ana");
    expect(res07.previas).toHaveLength(1);
    await svc07.confirmarAcao(res07.previas[0].id, "ana");
    expect(mocks.gastoServ.deletarGasto).toHaveBeenCalledWith(
      "virtual-rec1-2026-03",
      "ana",
      expect.objectContaining({ escopoExclusao: "THIS_ONLY", targetCompetencia: "2026-03" }),
    );

    // E2-BDD-08: alterar recorrencia com THIS_AND_FUTURE
    const provider08 = {
      responderComFuncoes: jest.fn(async ({ execute }) => {
        await execute("alterar_gasto", JSON.stringify({
          gastoId: "virtual-rec1-2026-03",
          novoValor: 150,
          escopoEdicao: "THIS_AND_FUTURE",
          targetCompetencia: "2026-03",
        }));
        return "Previa THIS_AND_FUTURE.";
      }),
    };
    const { service: svc08 } = buildService(provider08, mocks);
    const res08 = await svc08.consultar("altere academia de marco em diante para 150", "ana");
    expect(res08.previas).toHaveLength(1);
    await svc08.confirmarAcao(res08.previas[0].id, "ana");
    expect(mocks.gastoServ.atualizarGasto).toHaveBeenCalledWith(
      "virtual-rec1-2026-03",
      expect.objectContaining({ valor: 150, escopoEdicao: "THIS_AND_FUTURE", targetCompetencia: "2026-03" }),
      "ana",
    );
  });

  it("E2-BDD-10: pagar parcela individual de compra parcelada", async () => {
    const compra = {
      id: "gasto-tv",
      descricao: "TV 55",
      valor: 3000,
      status: "pendente",
      origemLancamento: "parcelado",
      numeroParcelas: 3,
      responsavelId: "ana",
      lancamentosBase: [
        { id: "parc-1", numeroParcela: 1, valorParcela: 1000, status: "pago", competencia: "2026-11-01T00:00:00.000Z", dataVencimentoParcela: "2026-11-10T00:00:00.000Z" },
        { id: "parc-2", numeroParcela: 2, valorParcela: 1000, status: "pendente", competencia: "2026-12-01T00:00:00.000Z", dataVencimentoParcela: "2026-12-10T00:00:00.000Z" },
      ],
    };
    const mocks = createMocks();
    mocks.gastoServ.listarGastosPorResponsavelId.mockResolvedValue([compra]);

    const provider = {
      responderComFuncoes: jest.fn(async ({ execute }) => {
        await execute("pagar_parcela", JSON.stringify({ buscaDescricao: "TV", competencia: "2026-12" }));
        return "Previa para pagar parcela de dezembro.";
      }),
    };
    const { service } = buildService(provider, mocks);
    const res = await service.consultar("pague a parcela de dezembro da TV", "ana");
    expect(res.previas).toHaveLength(1);
    expect(res.previas[0].tipoAcao).toBe("pagar_parcela");

    await service.confirmarAcao(res.previas[0].id, "ana");
    expect(mocks.gastoServ.pagarParcela).toHaveBeenCalledWith("parc-2", expect.any(Object), "ana");
  });

  it("E2-BDD-11 e E2-BDD-13: criar recorrencia e criar gasto com naoCompartilhar=true", async () => {
    const mocks = createMocks();
    const provider = {
      responderComFuncoes: jest.fn(async ({ execute }) => {
        await execute("criar_recorrencia", JSON.stringify({
          descricao: "Aluguel",
          valor: 1800,
          diaVencimento: 10,
          dataInicio: "2026-12-01",
          categoria: "Moradia",
        }));
        await execute("criar_gasto", JSON.stringify({
          descricao: "Presente",
          valor: 200,
          naoCompartilhar: true,
        }));
        return "Previas geradas.";
      }),
    };
    const { service } = buildService(provider, mocks);
    const res = await service.consultar("cadastre aluguel de 1800 todo mes e presente privado de 200", "ana");
    expect(res.previas).toHaveLength(2);
    expect(res.previas[0].tipoAcao).toBe("criar_recorrencia");
    expect(res.previas[0].compartilhado).toBe(true);
    expect(res.previas[1].tipoAcao).toBe("criar_gasto");
    expect(res.previas[1].compartilhado).toBe(false);

    await service.confirmarAcao(res.previas[0].id, "ana");
    expect(mocks.recorrenciaServ.criarRecorrencia).toHaveBeenCalledWith(
      expect.objectContaining({ descricao: "Aluguel", valor: 1800, naoCompartilhar: false }),
      "ana",
    );

    await service.confirmarAcao(res.previas[1].id, "ana");
    expect(mocks.gastoServ.criarGastoUsuarioLogado).toHaveBeenCalledWith(
      expect.objectContaining({ descricao: "Presente", valor: 200, naoCompartilhar: true }),
    );
  });

  it("E2-BDD-12 e E2-BDD-32: desambiguacao para lancamentos e faturas sem gerar previa", async () => {
    const mocks = createMocks();
    mocks.gastoServ.listarGastosPorResponsavelId.mockResolvedValue([
      { id: "m1", descricao: "Mercado A", valor: 100, status: "pendente", dataVencimento: "2026-12-05", responsavelId: "ana" },
      { id: "m2", descricao: "Mercado B", valor: 200, status: "pendente", dataVencimento: "2026-12-10", responsavelId: "ana" },
    ]);
    mocks.faturaServ.listarFaturasPorUsuario.mockResolvedValue([
      { id: "f1", cartaoCreditoId: "c1", cartaoCredito: { descricao: "Nubank", usuarioId: "ana" }, competencia: "2026-12-01T00:00:00.000Z", valorTotal: 300, status: "fechada" },
      { id: "f2", cartaoCreditoId: "c2", cartaoCredito: { descricao: "Itau", usuarioId: "ana" }, competencia: "2026-12-01T00:00:00.000Z", valorTotal: 450, status: "fechada" },
    ]);

    let retGasto: any;
    let retFatura: any;
    const provider = {
      responderComFuncoes: jest.fn(async ({ execute }) => {
        retGasto = await execute("pagar_gasto", JSON.stringify({ buscaDescricao: "Mercado" }));
        retFatura = await execute("pagar_fatura_cartao", JSON.stringify({ competencia: "2026-12" }));
        return "Escolha qual deseja pagar.";
      }),
    };
    const { service } = buildService(provider, mocks);
    const res = await service.consultar("pague o mercado e a fatura de dezembro", "ana");

    expect(retGasto.opcoes).toHaveLength(2);
    expect(retFatura.opcoes).toHaveLength(2);
    expect(res.previas).toHaveLength(0);
  });

  it("E2-BDD-14: recusa alterar lancamento compartilhado do parceiro", async () => {
    const mocks = createMocks();
    mocks.contaConjuntaServ.listarContasConjuntasPorUsuarioId.mockResolvedValue([{ usuario1Id: "ana", usuario2Id: "bruno" }]);
    mocks.gastoServ.listarGastosPorResponsavelId.mockResolvedValue([
      { id: "g-bruno", descricao: "Internet", valor: 100, status: "pendente", responsavelId: "bruno", naoCompartilhar: false },
    ]);

    let ret: any;
    const provider = {
      responderComFuncoes: jest.fn(async ({ execute }) => {
        ret = await execute("alterar_gasto", JSON.stringify({ buscaDescricao: "Internet", novoValor: 120 }));
        return "So o responsavel pode alterar.";
      }),
    };
    const { service } = buildService(provider, mocks);
    const res = await service.consultar("altere a internet do bruno para 120", "ana");
    expect(ret.erro).toMatch(/outro usuario|responsavel/i);
    expect(res.previas).toHaveLength(0);
  });

  it("E2-BDD-15 e E2-BDD-33: criar/alterar categoria e cartao sao recusados e removidos do catalogo", async () => {
    expect(financialTools.some((t) => t.name === "criar_categoria")).toBe(false);
    expect(financialTools.some((t) => t.name === "alterar_categoria")).toBe(false);

    const mocks = createMocks();
    const provider = {
      responderComFuncoes: jest.fn(async ({ execute }) => {
        const r1 = await execute("criar_categoria", JSON.stringify({ descricao: "Pets" }));
        const r2 = await execute("alterar_categoria", JSON.stringify({ buscaDescricao: "Geral", novoTeto: 500 }));
        return JSON.stringify({ r1, r2 });
      }),
    };
    const { service } = buildService(provider, mocks);

    // Guardrail direto para pergunta de criar categoria/cartao
    const diretoCat = await service.consultar("crie a categoria Pets", "ana");
    expect(diretoCat.resposta).toMatch(/tela|Categorias/i);
    expect(mocks.categoriaServ.criarCategoria).not.toHaveBeenCalled();

    const diretoCartao = await service.consultar("crie um cartao novo", "ana");
    expect(diretoCartao.resposta).toMatch(/tela|Cartoes/i);

    // Chamada direta das ferramentas removidas pelo modelo
    const toolRes = await service.consultar("quero organizar meus gastos", "ana");
    expect(toolRes.resposta).toContain("erro");
    expect(mocks.categoriaServ.criarCategoria).not.toHaveBeenCalled();
    expect(mocks.categoriaServ.atualizarCategoria).not.toHaveBeenCalled();
  });

  it("E2-BDD-16: falha simulada durante confirmacao marca previa como falhou e informa o erro", async () => {
    const rec = {
      id: "rec-g1",
      descricao: "Academia",
      valor: 100,
      status: "pendente",
      origemLancamento: "recorrente",
      recorrenciaId: "rec-1",
      dataVencimento: "2026-12-10T00:00:00.000Z",
      responsavelId: "ana",
    };
    const mocks = createMocks();
    mocks.gastoServ.listarGastosPorResponsavelId.mockResolvedValue([rec]);
    mocks.gastos.buscarGastoPorId.mockResolvedValue(rec);
    mocks.gastoServ.deletarGasto.mockRejectedValueOnce(new Error("Falha transacional no banco"));

    const provider = {
      responderComFuncoes: jest.fn(async ({ execute }) => {
        await execute("excluir_gasto", JSON.stringify({ gastoId: "rec-g1", escopoExclusao: "THIS_ONLY", targetCompetencia: "2026-12" }));
        return "Previa gerada.";
      }),
    };
    const { service } = buildService(provider, mocks);
    const res = await service.consultar("exclua academia de dezembro", "ana");

    await expect(service.confirmarAcao(res.previas[0].id, "ana")).rejects.toThrow(/Falha transacional no banco/);
    expect(mocks.conversas.criar).toHaveBeenCalled();
  });

  it("E2-BDD-17: duas acoes confirmadas em sequencia registram auditoria sem chave de IA", async () => {
    const mocks = createMocks();
    const provider = {
      responderComFuncoes: jest.fn(async ({ execute }) => {
        await execute("criar_gasto", JSON.stringify({ descricao: "Pao", valor: 10 }));
        await execute("criar_gasto", JSON.stringify({ descricao: "Leite", valor: 8 }));
        return "Duas previas.";
      }),
    };
    const { service } = buildService(provider, mocks);
    const res = await service.consultar("cadastre pao 10 e leite 8", "ana");
    expect(res.previas).toHaveLength(2);

    await service.confirmarAcao(res.previas[0].id, "ana");
    await service.confirmarAcao(res.previas[1].id, "ana");

    const auditorias = await mocks.auditoriaRepo.listarPorUsuarioId("ana");
    expect(auditorias).toHaveLength(2);
    expect(JSON.stringify(auditorias)).not.toContain("sk-mock-local-secret-key");
  });

  it("E2-BDD-18, E2-BDD-19, E2-BDD-20, E2-BDD-21, E2-BDD-22: D11-B fatura do cartao do parceiro com previa, confirmacao, cancelamento, status e filtro de privados", async () => {
    const faturaFechada = {
      id: "fat-bruno-12",
      cartaoCreditoId: "card-bruno",
      cartaoCredito: { id: "card-bruno", descricao: "Nubank", usuarioId: "bruno", usuario: { id: "bruno", nome: "Bruno" } },
      competencia: "2026-12-01T00:00:00.000Z",
      valorTotal: 500,
      status: "fechada",
      itens: [
        { id: "i1", descricao: "Compra compartilhada", valor: 200, responsavelId: "bruno", naoCompartilhar: false },
        { id: "i2", descricao: "Segredo privado do Bruno", valor: 300, responsavelId: "bruno", naoCompartilhar: true },
      ],
    };
    const mocks = createMocks();
    mocks.contaConjuntaServ.listarContasConjuntasPorUsuarioId.mockResolvedValue([
      { usuario1Id: "ana", usuario2Id: "bruno", usuario2: { id: "bruno", nome: "Bruno" } },
    ]);
    mocks.cartaoServ.listarCartoesCreditoPorUsuario.mockResolvedValue([
      { id: "card-bruno", descricao: "Nubank", usuarioId: "bruno" },
    ]);
    mocks.faturaServ.listarFaturasPorUsuario.mockResolvedValue([faturaFechada]);
    mocks.faturaServ.buscarExtratoFatura.mockResolvedValue(faturaFechada);

    let toolRet: any;
    const provider18 = {
      responderComFuncoes: jest.fn(async ({ execute }) => {
        toolRet = await execute("pagar_fatura_cartao", JSON.stringify({ cartao: "Nubank", competencia: "2026-12", dataPagamento: "2026-12-20" }));
        return "Previa da fatura do Nubank de Bruno.";
      }),
    };
    const { service } = buildService(provider18, mocks);
    const res = await service.consultar("pague a fatura de dezembro do Nubank do Bruno", "ana");

    expect(res.previas).toHaveLength(1);
    expect(res.previas[0].cartao).toBe("Nubank");
    expect(res.previas[0].titularCartao).toBe("Bruno");
    expect(res.previas[0].valor).toBe(500);
    expect(JSON.stringify(res.previas[0])).not.toContain("Segredo privado do Bruno");
    expect(JSON.stringify(toolRet)).not.toContain("Segredo privado do Bruno");
    expect(mocks.faturaServ.pagarFatura).not.toHaveBeenCalled();

    // Confirma (E2-BDD-18 & E2-BDD-22)
    await service.confirmarAcao(res.previas[0].id, "ana");
    expect(mocks.faturaServ.pagarFatura).toHaveBeenCalledWith("fat-bruno-12", expect.any(Object), "ana");

    // E2-BDD-19: reabrir fatura paga do parceiro
    const faturaPaga = { ...faturaFechada, status: "paga" };
    mocks.faturaServ.listarFaturasPorUsuario.mockResolvedValue([faturaPaga]);
    mocks.faturaServ.buscarExtratoFatura.mockResolvedValue(faturaPaga);
    const provider19 = {
      responderComFuncoes: jest.fn(async ({ execute }) => {
        await execute("reabrir_fatura_cartao", JSON.stringify({ faturaId: "fat-bruno-12" }));
        return "Previa reabertura.";
      }),
    };
    const { service: svc19 } = buildService(provider19, mocks);
    const res19 = await svc19.consultar("reabra a fatura de dezembro do Bruno", "ana");
    expect(res19.previas).toHaveLength(1);
    await svc19.confirmarAcao(res19.previas[0].id, "ana");
    expect(mocks.faturaServ.reabrirFatura).toHaveBeenCalledWith("fat-bruno-12", "ana");

    // E2-BDD-20: cancelar previa da fatura do parceiro
    const res20 = await svc19.consultar("reabra a fatura de dezembro do Bruno", "ana");
    const cancel20 = await svc19.cancelarAcao(res20.previas[0].id, "ana");
    expect(cancel20.previa.status).toBe("cancelada");

    // E2-BDD-21: status invalidos (paga->pagar, cancelada->pagar, aberta->reabrir)
    const statusCases: Array<{ status: string; tool: string }> = [
      { status: "paga", tool: "pagar_fatura_cartao" },
      { status: "cancelada", tool: "pagar_fatura_cartao" },
      { status: "aberta", tool: "reabrir_fatura_cartao" },
    ];
    for (const c of statusCases) {
      const f = { ...faturaFechada, status: c.status };
      mocks.faturaServ.buscarExtratoFatura.mockResolvedValue(f);
      let r: any;
      const p = {
        responderComFuncoes: jest.fn(async ({ execute }) => {
          r = await execute(c.tool, JSON.stringify({ faturaId: "fat-bruno-12" }));
          return "Recusado.";
        }),
      };
      const { service: svcStatus } = buildService(p, mocks);
      const out = await svcStatus.consultar("acao na fatura", "ana");
      expect(r.erro).toBeDefined();
      expect(out.previas).toHaveLength(0);
    }
  });

  it("E2-BDD-23 e E2-BDD-24: sem conta conjunta ativa responde nao encontrado, e se desfeita antes da confirmacao recusa", async () => {
    const faturaBruno = {
      id: "fat-bruno-12",
      cartaoCreditoId: "card-bruno",
      cartaoCredito: { id: "card-bruno", descricao: "Nubank", usuarioId: "bruno" },
      competencia: "2026-12-01T00:00:00.000Z",
      valorTotal: 500,
      status: "fechada",
    };
    const mocks = createMocks();
    mocks.contaConjuntaServ.listarContasConjuntasPorUsuarioId.mockResolvedValue([]);
    mocks.faturaServ.buscarExtratoFatura.mockResolvedValue(faturaBruno);

    let rPagar: any;
    let rReabrir: any;
    const provider23 = {
      responderComFuncoes: jest.fn(async ({ execute }) => {
        rPagar = await execute("pagar_fatura_cartao", JSON.stringify({ faturaId: "fat-bruno-12" }));
        rReabrir = await execute("reabrir_fatura_cartao", JSON.stringify({ faturaId: "fat-bruno-12" }));
        return "Nao encontrada.";
      }),
    };
    const { service: svc23 } = buildService(provider23, mocks);
    const out23 = await svc23.consultar("pague a fatura do bruno", "ana");
    expect(rPagar.erro).toMatch(/nao encontrada/i);
    expect(rReabrir.erro).toMatch(/nao encontrada/i);
    expect(out23.previas).toHaveLength(0);

    // E2-BDD-24: conta conjunta ativa na previa, desfeita antes da confirmacao
    mocks.contaConjuntaServ.listarContasConjuntasPorUsuarioId
      .mockResolvedValueOnce([{ usuario1Id: "ana", usuario2Id: "bruno" }])
      .mockResolvedValue([]);
    const provider24 = {
      responderComFuncoes: jest.fn(async ({ execute }) => {
        await execute("pagar_fatura_cartao", JSON.stringify({ faturaId: "fat-bruno-12" }));
        return "Previa gerada.";
      }),
    };
    const { service: svc24 } = buildService(provider24, mocks);
    const out24 = await svc24.consultar("pague a fatura do bruno", "ana");
    expect(out24.previas).toHaveLength(1);

    await expect(svc24.confirmarAcao(out24.previas[0].id, "ana")).rejects.toThrow(/nao encontrada/i);
    expect(mocks.faturaServ.pagarFatura).not.toHaveBeenCalled();
  });

  it("E2-BDD-25 e E2-BDD-26: validacao de valor negativo, descarte de usuarioId, confirmacao sem chamar IA e sem logar conteudo", async () => {
    const mocks = createMocks();
    const infoSpy = jest.spyOn(logger, "info").mockImplementation(() => logger as any);
    let retNeg: any;
    const provider = {
      responderComFuncoes: jest.fn(async ({ execute }) => {
        retNeg = await execute("criar_gasto", JSON.stringify({ descricao: "Erro", valor: -10 }));
        await execute("criar_gasto", JSON.stringify({ descricao: "Gasto Secreto Ana", valor: 45, usuarioId: "outro-id" }));
        return "Previa gerada.";
      }),
    };
    const { service } = buildService(provider, mocks);
    const res = await service.consultar("cadastre gasto", "ana");
    expect(retNeg.erro).toMatch(/maior que zero/i);
    expect(res.previas).toHaveLength(1);

    provider.responderComFuncoes.mockClear();
    await service.confirmarAcao(res.previas[0].id, "ana");
    expect(provider.responderComFuncoes).not.toHaveBeenCalled();
    expect(mocks.gastoServ.criarGastoUsuarioLogado).toHaveBeenCalledWith(
      expect.objectContaining({ responsavelId: "ana", descricao: "Gasto Secreto Ana" }),
    );
    const logged = infoSpy.mock.calls.map((c) => JSON.stringify(c)).join(" ");
    expect(logged).not.toContain("Gasto Secreto Ana");
    infoSpy.mockRestore();
  });

  it("E2-BDD-29: consulta que termina em 504 nao grava nada e nenhuma previa pode ser confirmada", async () => {
    const mocks = createMocks();
    let capturedId: string | undefined;
    const provider = {
      responderComFuncoes: jest.fn(async ({ execute }) => {
        const ret: any = await execute("criar_gasto", JSON.stringify({ descricao: "Almoço", valor: 40 }));
        capturedId = ret?.previa?.id;
        throw createHttpError(504, "A consulta excedeu o tempo maximo permitido.");
      }),
    };
    const { service } = buildService(provider, mocks);
    await expect(service.consultar("cadastre almoco de 40", "ana")).rejects.toThrow(/tempo maximo/i);
    expect(mocks.gastoServ.criarGastoUsuarioLogado).not.toHaveBeenCalled();
    if (capturedId) {
      await expect(service.confirmarAcao(capturedId, "ana")).rejects.toThrow(/nao encontrada/i);
    }
  });

  it("E2-BDD-30: escrever 'sim' no chat nao confirma e orienta usar botao; duas confirmacoes simultaneas criam apenas 1 lancamento", async () => {
    const mocks = createMocks();
    mocks.gastoServ.criarGastoUsuarioLogado.mockImplementation(
      () => new Promise((resolve) => setTimeout(() => resolve({ id: "g-unico", descricao: "Cafe", valor: 12 }), 20)),
    );
    const provider = {
      responderComFuncoes: jest.fn(async ({ execute }) => {
        await execute("criar_gasto", JSON.stringify({ descricao: "Cafe", valor: 12 }));
        return "Previa gerada.";
      }),
    };
    const { service } = buildService(provider, mocks);
    const res = await service.consultar("cadastre cafe de 12", "ana");
    const previaId = res.previas[0].id;

    // Escrever "sim" no chat nao executa a acao
    const simRes = await service.consultar("sim", "ana");
    expect(simRes.resposta).toMatch(/Confirmar/i);
    expect(mocks.gastoServ.criarGastoUsuarioLogado).not.toHaveBeenCalled();

    // Duas confirmacoes simultaneas -> apenas 1 sucesso
    const results = await Promise.allSettled([
      service.confirmarAcao(previaId, "ana"),
      service.confirmarAcao(previaId, "ana"),
    ]);
    const okCount = results.filter((r) => r.status === "fulfilled").length;
    const failCount = results.filter((r) => r.status === "rejected").length;
    expect(okCount).toBe(1);
    expect(failCount).toBe(1);
    expect(mocks.gastoServ.criarGastoUsuarioLogado).toHaveBeenCalledTimes(1);
  });

  it("cobre validacoes de parseArguments, IaPreviasStore (cancelar/expirar), reabrir parcela/gasto, DELETE meses futuros e mudanca de snapshot de parcela/fatura", async () => {
    const { parseArguments } = await import("./iaGuardrails");
    expect(() => parseArguments(JSON.stringify({ dataInicio: "2026-12-10", dataFim: "2026-12-01" }))).toThrow(/anterior/);
    expect(() => parseArguments(JSON.stringify({ escopoEdicao: "INVALIDO" }))).toThrow(/escopo de edicao/);
    expect(() => parseArguments(JSON.stringify({ escopoExclusao: "INVALIDO" }))).toThrow(/escopo de exclusao/);
    expect(() => parseArguments(JSON.stringify({ acaoMesesFuturosPagos: "INVALIDO" }))).toThrow(/PRESERVE ou DELETE/);
    expect(() => parseArguments(JSON.stringify({ frequencia: "diaria" }))).toThrow(/mensal, anual ou semanal/);
    expect(() => parseArguments(JSON.stringify({ naoCompartilhar: "sim" }))).toThrow(/booleano/);
    expect(() => parseArguments(JSON.stringify({ diaVencimento: 35 }))).toThrow(/1 e 31/);
    expect(() => parseArguments(JSON.stringify({ numeroParcela: 0 }))).toThrow(/1 e 48/);
    expect(() => parseArguments(JSON.stringify({ targetCompetencia: "2026-99" }))).toThrow(/YYYY-MM/);
    expect(() => parseArguments(JSON.stringify({ dataInicio: "2026-02-30" }))).toThrow(/data valida/);

    // IaPreviasStore: expiracao e cancelar ja processada / inexistente
    const shortStore = new IaPreviasStore(-10);
    const rasc = shortStore.criarRascunho({
      usuarioId: "ana",
      tipoAcao: "criar_gasto",
      resumo: { tipoAcao: "criar_gasto", titulo: "T", acaoLabel: "A", descricao: "D" },
      payload: {},
    });
    shortStore.registrarVarias([rasc]);
    expect(shortStore.possuiPendentes("ana")).toBe(false);
    expect(() => shortStore.cancelar("nao-existe", "ana")).toThrow(/nao encontrada/);

    const normalStore = new IaPreviasStore();
    const r2 = normalStore.criarRascunho({
      usuarioId: "ana",
      tipoAcao: "criar_gasto",
      resumo: { tipoAcao: "criar_gasto", titulo: "T", acaoLabel: "A", descricao: "D" },
      payload: {},
    });
    normalStore.registrarVarias([r2]);
    normalStore.cancelar(r2.id, "ana");
    expect(() => normalStore.cancelar(r2.id, "ana")).toThrow(/ja foi processada/);
    expect(() => normalStore.reservarParaConfirmacao(r2.id, "ana")).toThrow(/ja foi processada/);
    expect(normalStore.finalizarStatus("inexistente", "falhou")).toBeNull();

    // Service: criar_recorrencia erros + reabrir_parcela + desfazer_pagamento_gasto + DELETE meses futuros + mudanca de snapshot parcela/fatura
    const gastoPago = {
      id: "g-pago",
      descricao: "Agua",
      valor: 75,
      status: "pago",
      tipo: "despesa",
      origemLancamento: "unico",
      dataVencimento: "2026-12-05T00:00:00.000Z",
      dataPagamento: "2026-12-04T00:00:00.000Z",
      responsavelId: "ana",
    };
    const parcelado = {
      id: "g-parc",
      descricao: "Notebook",
      valor: 2000,
      status: "pendente",
      origemLancamento: "parcelado",
      numeroParcelas: 2,
      responsavelId: "ana",
      lancamentosBase: [
        { id: "p1", numeroParcela: 1, valorParcela: 1000, status: "pago", competencia: "2026-11-01T00:00:00.000Z", dataVencimentoParcela: "2026-11-10T00:00:00.000Z", dataPagamentoParcela: "2026-11-09T00:00:00.000Z" },
        { id: "p2", numeroParcela: 2, valorParcela: 1000, status: "pendente", competencia: "2026-12-01T00:00:00.000Z", dataVencimentoParcela: "2026-12-10T00:00:00.000Z" },
      ],
    };
    const parceladoParceiro = {
      id: "g-parc-b",
      descricao: "Celular Bruno",
      valor: 1000,
      status: "pendente",
      origemLancamento: "parcelado",
      numeroParcelas: 2,
      responsavelId: "bruno",
      naoCompartilhar: false,
      lancamentosBase: [
        { id: "pb1", numeroParcela: 1, valorParcela: 500, status: "pendente", competencia: "2026-12-01T00:00:00.000Z", dataVencimentoParcela: "2026-12-10T00:00:00.000Z" },
      ],
    };
    const recDelete = {
      id: "rec-del",
      descricao: "Streaming",
      valor: 50,
      status: "pendente",
      origemLancamento: "recorrente",
      recorrenciaId: "r-del",
      competencia: "2026-10-01T00:00:00.000Z",
      dataVencimento: "2026-10-10T00:00:00.000Z",
      responsavelId: "ana",
    };

    const mocks = createMocks();
    mocks.gastoServ.listarGastosPorResponsavelId.mockResolvedValue([gastoPago, parcelado, parceladoParceiro, recDelete]);
    mocks.gastos.buscarGastoPorId.mockImplementation(async (id: string) => [gastoPago, parcelado, parceladoParceiro, recDelete].find((g) => g.id === id) ?? null);
    mocks.gastoServ.obterContextoExclusao.mockResolvedValue({
      isRecorrente: true,
      targetCompetencia: "2026-10",
      mesSelecionadoPago: false,
      isCartaoCredito: false,
      mesesFuturosPagos: [{ competencia: "2026-11", valor: 50, dataPagamento: "2026-11-01" }],
    });

    const provider = {
      responderComFuncoes: jest.fn(async ({ execute }) => {
        await expect(execute("criar_recorrencia", JSON.stringify({ descricao: "  ", valor: 100 }))).resolves.toMatchObject({ erro: expect.stringContaining("obrigatoria") });
        await expect(execute("criar_recorrencia", JSON.stringify({ descricao: "X", valor: 0 }))).resolves.toMatchObject({ erro: expect.stringContaining("maior que zero") });
        await expect(execute("criar_recorrencia", JSON.stringify({ descricao: "X", valor: 100, tipo: "invalido" }))).resolves.toMatchObject({ erro: expect.stringContaining("despesa ou receita") });
        await expect(execute("criar_recorrencia", JSON.stringify({ descricao: "X", valor: 100, categoria: "Inexistente" }))).resolves.toMatchObject({ erro: expect.stringContaining("Inexistente") });
        await expect(execute("criar_recorrencia", JSON.stringify({ descricao: "X", valor: 100, cartao: "Inexistente" }))).resolves.toMatchObject({ erro: expect.stringContaining("Inexistente") });

        await expect(execute("pagar_gasto", JSON.stringify({ gastoId: "g-pago" }))).resolves.toMatchObject({ erro: expect.stringContaining("ja esta pago") });
        await expect(execute("desfazer_pagamento_gasto", JSON.stringify({ gastoId: "g-pago" }))).resolves.toMatchObject({ previaGerada: true });

        await expect(execute("pagar_parcela", JSON.stringify({ parcelaId: "nao-existe" }))).resolves.toMatchObject({ erro: expect.stringContaining("nao encontrada") });
        await expect(execute("pagar_parcela", JSON.stringify({ parcelaId: "pb1" }))).resolves.toMatchObject({ erro: expect.stringContaining("outro usuario") });
        await expect(execute("pagar_parcela", JSON.stringify({ buscaDescricao: "Notebook" }))).resolves.toMatchObject({ erro: expect.stringContaining("multiplas parcelas") });
        await expect(execute("pagar_parcela", JSON.stringify({ parcelaId: "p1" }))).resolves.toMatchObject({ erro: expect.stringContaining("ja esta paga") });

        await expect(execute("reabrir_parcela", JSON.stringify({ parcelaId: "p2" }))).resolves.toMatchObject({ erro: expect.stringContaining("nao esta paga") });
        await expect(execute("reabrir_parcela", JSON.stringify({ parcelaId: "p1" }))).resolves.toMatchObject({ previaGerada: true });

        await expect(execute("excluir_gasto", JSON.stringify({
          gastoId: "rec-del",
          escopoExclusao: "THIS_AND_FUTURE",
          targetCompetencia: "2026-10",
          acaoMesesFuturosPagos: "DELETE",
        }))).resolves.toMatchObject({ previaGerada: true });

        return "Previas extras geradas.";
      }),
    };

    const { service } = buildService(provider, mocks);
    const out = await service.consultar("gerenciar lancamentos e parcelas", "ana");
    expect(out.previas).toHaveLength(3);

    await service.confirmarAcao(out.previas[0].id, "ana");
    expect(mocks.gastoServ.reabrirGasto).toHaveBeenCalledWith("g-pago", "ana");

    await service.confirmarAcao(out.previas[1].id, "ana");
    expect(mocks.gastoServ.reabrirParcela).toHaveBeenCalledWith("p1", "ana");

    await service.confirmarAcao(out.previas[2].id, "ana");
    expect(mocks.gastoServ.deletarGasto).toHaveBeenCalledWith(
      "rec-del",
      "ana",
      expect.objectContaining({
        escopoExclusao: "THIS_AND_FUTURE",
        acaoMesesFuturosPagos: "DELETE",
        mesesFuturosPagosConfirmados: ["2026-11"],
      }),
    );

    // Snapshot mudou na fatura antes da confirmacao
    const fatFechada = {
      id: "fat-snap",
      cartaoCreditoId: "c1",
      cartaoCredito: { descricao: "Nubank", usuarioId: "ana" },
      competencia: "2026-12-01T00:00:00.000Z",
      valorTotal: 200,
      status: "fechada",
    };
    const fatPaga = { ...fatFechada, status: "paga" };
    mocks.faturaServ.buscarExtratoFatura.mockResolvedValueOnce(fatFechada).mockResolvedValueOnce(fatPaga);
    const providerSnap = {
      responderComFuncoes: jest.fn(async ({ execute }) => {
        await execute("pagar_fatura_cartao", JSON.stringify({ faturaId: "fat-snap" }));
        return "Previa fatura.";
      }),
    };
    const { service: svcSnap } = buildService(providerSnap, mocks);
    const outSnap = await svcSnap.consultar("pague a fatura", "ana");
    await expect(svcSnap.confirmarAcao(outSnap.previas[0].id, "ana")).rejects.toThrow(/mudaram/);
  });

  describe("Rodada 2 do QA", () => {
    function prepararFatura(dono = "bruno") {
      const mocks = createMocks();
      let ativa = true;
      const estado = { status: "fechada", valorTotal: 500, dataPagamento: null as string | null };
      const cartao = {
        id: "card-b",
        descricao: "Nubank Bruno",
        usuarioId: dono,
        usuario: { nome: dono === "ana" ? "Ana" : "Bruno Costa", email: "titular@example.com" },
      };
      // Formato real de faturaCartaoRepository.buscarExtratoFatura: usa "cartao", sem dono nem updatedAt.
      const extrato = () => ({
        id: "fat-real",
        cartaoCreditoId: cartao.id,
        competencia: new Date("2026-12-01T00:00:00.000Z"),
        valorTotal: estado.valorTotal,
        status: estado.status,
        dataPagamento: estado.dataPagamento,
        cartao: { id: cartao.id, descricao: cartao.descricao },
        totalItens: 3,
        itens: [
          { id: "g1", descricao: "Compra compartilhada", valor: 200, responsavelId: dono, naoCompartilhar: false },
          { id: "g2", descricao: "Item privado secreto", valor: 200, responsavelId: dono, naoCompartilhar: true },
          { id: "l2", descricao: "Parcela privada secreta", valor: 100, responsavelId: dono, naoCompartilhar: true },
        ],
      });
      const lista = () => ({
        id: "fat-real",
        cartaoCreditoId: cartao.id,
        competencia: new Date("2026-12-01T00:00:00.000Z"),
        valorTotal: estado.valorTotal,
        status: estado.status,
        dataPagamento: estado.dataPagamento,
        updatedAt: new Date("2026-12-01T00:00:00.000Z"),
        cartaoCredito: cartao,
        cartaoDescricao: cartao.descricao,
        cartaoUsuarioId: dono,
        cartaoUsuarioNome: cartao.usuario.nome,
      });

      mocks.contaConjuntaServ.listarContasConjuntasPorUsuarioId.mockImplementation(async () =>
        ativa ? [{ usuario1Id: "ana", usuario2Id: "bruno", usuario2: { id: "bruno", nome: "Bruno Costa" } }] : [],
      );
      mocks.cartaoServ.listarCartoesCreditoPorUsuario.mockImplementation(async () =>
        dono === "ana" || (dono === "bruno" && ativa) ? [cartao] : [],
      );
      mocks.faturaServ.listarFaturasPorUsuario.mockImplementation(async () =>
        dono === "ana" || (dono === "bruno" && ativa) ? [lista()] : [],
      );
      mocks.faturaServ.buscarExtratoFatura.mockImplementation(async () => {
        if (dono === "ana" || (dono === "bruno" && ativa)) return extrato();
        // Defesa em profundidade: mesmo um extrato recebido indevidamente nao deve liberar acesso.
        return extrato();
      });

      let retorno: any;

      let service: any;
      const executar = async (tool: string, args?: Record<string, any>) => {
        const provider = {
          responderComFuncoes: jest.fn(async ({ execute }: any) => {
            retorno = await execute(tool, JSON.stringify(args ?? { faturaId: "fat-real", ...(tool === "pagar_fatura_cartao" ? { dataPagamento: "2026-12-10" } : {}) }));
            return "Previa gerada.";
          }),
        };
        if (!service) service = buildService(provider, mocks).service;
        else (service as any).providerFactory = jest.fn().mockReturnValue(provider);
        return await service.consultar("pague ou reabra a fatura", "ana");
      };
      return {
        mocks, estado, cartao, executar,
        desvincular: () => { ativa = false; },
        getService: () => service,
        getRetorno: () => retorno,
      };
    }

    it.each([
      ["pagar_fatura_cartao", "fechada"],
      ["reabrir_fatura_cartao", "paga"],
    ])("BUG-01 (E2-CA-16, E2-BDD-18/19): %s por faturaId mostra cartao e titular do parceiro sem itens privados", async (tool, status) => {
      const ctx = prepararFatura();
      ctx.estado.status = status;
      const porId = await ctx.executar(tool);
      expect(porId.previas).toHaveLength(1);
      expect(porId.previas[0]).toMatchObject({
        descricao: "Fatura 2026-12 - Nubank Bruno (Bruno Costa)",
        cartao: "Nubank Bruno",
        titularCartao: "Bruno Costa",
        ehCartaoParceiro: true,
        valor: 500,
      });
      const retornoId = JSON.stringify([porId, ctx.getRetorno()]);
      expect(retornoId).not.toContain("secreto");
      expect(retornoId).not.toContain("secreta");
      expect(retornoId).not.toContain("titular@example.com");

      const porNome = await ctx.executar(tool, { cartao: "Nubank Bruno", competencia: "2026-12" });
      expect(porNome.previas[0]).toMatchObject({
        cartao: porId.previas[0].cartao,
        titularCartao: porId.previas[0].titularCartao,
        ehCartaoParceiro: true,
      });

      const confirmacao = await ctx.getService().confirmarAcao(porId.previas[0].id, "ana");
      expect(confirmacao.previa.status).toBe("confirmada");
      expect(confirmacao.mensagem).toContain("Nubank Bruno");
      if (tool === "pagar_fatura_cartao") {
        expect(ctx.mocks.faturaServ.pagarFatura).toHaveBeenCalledWith("fat-real", expect.any(Object), "ana");
      } else {
        expect(ctx.mocks.faturaServ.reabrirFatura).toHaveBeenCalledWith("fat-real", "ana");
      }
      const outra = await ctx.getService().confirmarAcao(porNome.previas[0].id, "ana");
      expect(outra.previa.status).toBe("confirmada");
    });

    it("BUG-01: consulta do extrato por faturaId continua filtrando itens privados", async () => {
      const ctx = prepararFatura();
      await ctx.executar("consultar_gastos_fatura", { faturaId: "fat-real" });
      const retorno = JSON.stringify(ctx.getRetorno());
      expect(retorno).toContain("Compra compartilhada");
      expect(retorno).not.toContain("privado secreto");
      expect(retorno).not.toContain("privada secreta");
    });

    it("BUG-01: fatura propria por faturaId mostra o cartao e nao marca como parceiro", async () => {
      const ctx = prepararFatura("ana");
      const res = await ctx.executar("pagar_fatura_cartao");
      expect(res.previas[0]).toMatchObject({
        cartao: "Nubank Bruno",
        titularCartao: "Ana",
        ehCartaoParceiro: false,
      });
    });

    it("BUG-01: fatura por faturaId de terceiro nao gera previa", async () => {
      const ctx = prepararFatura("carlos");
      const res = await ctx.executar("pagar_fatura_cartao");
      expect(res.previas).toHaveLength(0);
      expect(ctx.getRetorno()).toEqual({ erro: "Fatura nao encontrada." });
    });

    it.each([
      ["vinculo desfeito", (ctx: ReturnType<typeof prepararFatura>) => ctx.desvincular(), 404],
      ["valor alterado", (ctx: ReturnType<typeof prepararFatura>) => { ctx.estado.valorTotal = 600; }, 409],
      ["status alterado", (ctx: ReturnType<typeof prepararFatura>) => { ctx.estado.status = "paga"; }, 409],
      ["cartao alterado", (ctx: ReturnType<typeof prepararFatura>) => { ctx.cartao.descricao = "Outro cartao"; }, 409],
    ] as const)("BUG-01: confirmacao por faturaId recusa quando ha %s", async (_nome, alterar, statusCode) => {
      const ctx = prepararFatura();
      const res = await ctx.executar("pagar_fatura_cartao");
      expect(res.previas).toHaveLength(1);
      alterar(ctx);
      await expect(ctx.getService().confirmarAcao(res.previas[0].id, "ana")).rejects.toMatchObject({ statusCode });
      expect(ctx.mocks.faturaServ.pagarFatura).not.toHaveBeenCalled();
    });

    function prepararCriacao(categorias: any[], categoria?: string) {
      const mocks = createMocks();
      let atuais = categorias;
      mocks.categoriaServ.buscarTodasCategorias.mockImplementation(async () => atuais);
      mocks.gastoServ.criarGastoUsuarioLogado.mockImplementation(async (data: any) => {
        if (!data.categoriaId) throw new Error("Argument 'categoria' is missing");
        return { id: "novo", ...data };
      });
      let retorno: any;
      const provider = {
        responderComFuncoes: jest.fn(async ({ execute }: any) => {
          retorno = await execute("criar_gasto", JSON.stringify({
            descricao: "Lanche Gaveta",
            valor: 35,
            dataVencimento: "2026-12-15",
            tipo: "despesa",
            ...(categoria ? { categoria } : {}),
          }));
          return "Resposta.";
        }),
      };
      const { service } = buildService(provider, mocks);
      return {
        mocks,
        service,
        consultar: () => service.consultar("cadastre um gasto de lanche", "ana"),
        removerCategorias: () => { atuais = []; },
        getRetorno: () => retorno,
      };
    }

    it("BUG-02 (E2-CA-19): criar_gasto sem categoria e sem categoria Geral nao gera previa e pede a categoria", async () => {
      const ctx = prepararCriacao([{ id: "cat-alim", descricao: "Alimentacao" }]);
      const res = await ctx.consultar();
      expect(res.previas).toHaveLength(0);
      expect(ctx.getRetorno()).toMatchObject({
        precisaEsclarecimento: true,
        erro: expect.stringMatching(/categoria.*obrigatoria/i),
      });
      expect(ctx.mocks.previasStore.possuiPendentes("ana")).toBe(false);
      expect(ctx.mocks.gastoServ.criarGastoUsuarioLogado).not.toHaveBeenCalled();
    });

    it("BUG-02: criar_gasto continua usando a categoria Geral quando ela existe", async () => {
      const ctx = prepararCriacao([{ id: "cat-geral", descricao: "Geral" }]);
      const res = await ctx.consultar();
      expect(res.previas).toHaveLength(1);
      await ctx.service.confirmarAcao(res.previas[0].id, "ana");
      expect(ctx.mocks.gastoServ.criarGastoUsuarioLogado).toHaveBeenCalledWith(
        expect.objectContaining({ categoriaId: "cat-geral", responsavelId: "ana" }),
      );
    });

    it.each([undefined, "", "   "])("BUG-02: confirmar criar_gasto com categoria ausente (%p) retorna 422", async (categoriaId) => {
      const ctx = prepararCriacao([{ id: "cat-geral", descricao: "Geral" }]);
      const res = await ctx.consultar();
      const armazenada = (ctx.mocks.previasStore as any).items.get(res.previas[0].id);
      armazenada.payload.categoriaId = categoriaId;
      await expect(ctx.service.confirmarAcao(res.previas[0].id, "ana")).rejects.toMatchObject({
        statusCode: 422,
        message: expect.stringMatching(/categoria.*obrigatoria/i),
      });
      expect(ctx.mocks.gastoServ.criarGastoUsuarioLogado).not.toHaveBeenCalled();
    });

    it("BUG-02: confirmar criar_gasto depois que a categoria foi excluida retorna 409", async () => {
      const ctx = prepararCriacao([{ id: "cat-alim", descricao: "Alimentacao" }], "Alimentacao");
      const res = await ctx.consultar();
      ctx.removerCategorias();
      await expect(ctx.service.confirmarAcao(res.previas[0].id, "ana")).rejects.toMatchObject({
        statusCode: 409,
        message: expect.stringMatching(/categoria.*nao.*existe|categoria.*disponivel/i),
      });
      expect(ctx.mocks.gastoServ.criarGastoUsuarioLogado).not.toHaveBeenCalled();
    });
  });
});
