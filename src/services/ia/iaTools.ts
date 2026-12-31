import { LlmFunctionTool } from "../../ports/outbound/llmProviderPort";

export const financialTools: LlmFunctionTool[] = [
  // --- Consultas de Lançamentos e Resumos ---
  {
    type: "function",
    name: "resumo_financeiro",
    description: "Calcula totais de receitas, despesas, pagos e pendentes dos registros do usuario e da conta conjunta (quando existente) no periodo informado pela data de vencimento, incluindo projecoes de recorrencias.",
    parameters: {
      type: "object",
      properties: {
        de: { type: "string", description: "Data inicial no formato YYYY-MM-DD." },
        ate: { type: "string", description: "Data final no formato YYYY-MM-DD." },
        responsavel: { type: "string", description: "Nome ou parte do nome da pessoa responsavel pelo gasto para consultar totais de um membro do casal." },
      },
      required: [],
      additionalProperties: false,
    },
    strict: false,
  },
  {
    type: "function",
    name: "listar_gastos",
    description: "Lista lancamentos do usuario e compartilhados da conta conjunta no periodo informado (incluindo projecoes de recorrencias), podendo filtrar por vencimento, status, tipo, cartao e responsavel.",
    parameters: {
      type: "object",
      properties: {
        de: { type: "string", description: "Data inicial YYYY-MM-DD." },
        ate: { type: "string", description: "Data final YYYY-MM-DD." },
        status: { type: "string", enum: ["pendente", "pago", "atrasado", "cancelado"] },
        tipo: { type: "string", enum: ["receita", "despesa"] },
        cartao: { type: "string", description: "Parte do nome do cartao de credito, como Nubank." },
        responsavel: { type: "string", description: "Nome ou parte do nome do responsavel pelo lancamento." },
        limite: { type: "integer", minimum: 1, maximum: 50 },
      },
      required: [],
      additionalProperties: false,
    },
    strict: false,
  },
  {
    type: "function",
    name: "detalhar_gasto",
    description: "Consulta os detalhes de um lancamento especifico pelo seu ID, respeitando o acesso do usuario autenticado e da conta conjunta ativa.",
    parameters: {
      type: "object",
      properties: {
        gastoId: { type: "string", description: "ID do lancamento a detalhar." },
      },
      required: ["gastoId"],
      additionalProperties: false,
    },
    strict: false,
  },
  {
    type: "function",
    name: "top_categorias",
    description: "Agrupa as despesas por categoria e ordena pelo maior valor no periodo de vencimento informado.",
    parameters: {
      type: "object",
      properties: {
        de: { type: "string", description: "Data inicial YYYY-MM-DD." },
        ate: { type: "string", description: "Data final YYYY-MM-DD." },
        responsavel: { type: "string", description: "Nome ou parte do nome do responsavel pelo gasto." },
        limite: { type: "integer", minimum: 1, maximum: 10 },
      },
      required: [],
      additionalProperties: false,
    },
    strict: false,
  },

  // --- Relatórios, Projeção Anual, Insights, Recorrências e Conta Conjunta (E1-CA-17) ---
  {
    type: "function",
    name: "consultar_evolucao_mensal",
    description: "Consulta a evolucao mensal de receitas e despesas no periodo informado (mesmos valores do relatorio de evolucao mensal).",
    parameters: {
      type: "object",
      properties: {
        de: { type: "string", description: "Data inicial YYYY-MM-DD." },
        ate: { type: "string", description: "Data final YYYY-MM-DD." },
      },
      required: ["de", "ate"],
      additionalProperties: false,
    },
    strict: false,
  },
  {
    type: "function",
    name: "consultar_comparativo_mensal",
    description: "Compara receitas e despesas entre dois meses (mesAtual e mesAnterior no formato YYYY-MM).",
    parameters: {
      type: "object",
      properties: {
        mesAtual: { type: "string", description: "Mes de referencia atual no formato YYYY-MM." },
        mesAnterior: { type: "string", description: "Mes anterior para comparacao no formato YYYY-MM." },
      },
      required: ["mesAtual", "mesAnterior"],
      additionalProperties: false,
    },
    strict: false,
  },
  {
    type: "function",
    name: "consultar_quem_gasta_mais",
    description: "Consulta o comparativo de quem gastou mais na conta conjunta no periodo informado.",
    parameters: {
      type: "object",
      properties: {
        de: { type: "string", description: "Data inicial YYYY-MM-DD." },
        ate: { type: "string", description: "Data final YYYY-MM-DD." },
      },
      required: ["de", "ate"],
      additionalProperties: false,
    },
    strict: false,
  },
  {
    type: "function",
    name: "consultar_projecao_anual",
    description: "Consulta a projecao financeira anual (receitas, despesas, saldo mensal e categorias) para o ano informado.",
    parameters: {
      type: "object",
      properties: {
        ano: { type: "integer", minimum: 1900, maximum: 9999, description: "Ano desejado (ex: 2026 ou 2027)." },
        categoria: { type: "string", description: "Nome opcional da categoria para filtrar a projecao." },
        visao: { type: "string", enum: ["consolidado", "por_categoria", "por_responsavel"], description: "Visao opcional da projecao anual." },
      },
      required: [],
      additionalProperties: false,
    },
    strict: false,
  },
  {
    type: "function",
    name: "consultar_insights_gargalos",
    description: "Consulta insights automaticos e gargalos financeiros identificados no periodo informado.",
    parameters: {
      type: "object",
      properties: {
        de: { type: "string", description: "Data inicial YYYY-MM-DD." },
        ate: { type: "string", description: "Data final YYYY-MM-DD." },
      },
      required: ["de", "ate"],
      additionalProperties: false,
    },
    strict: false,
  },
  {
    type: "function",
    name: "listar_recorrencias",
    description: "Lista as recorrencias cadastradas do usuario e compartilhadas da conta conjunta.",
    parameters: {
      type: "object",
      properties: {
        tipo: { type: "string", enum: ["receita", "despesa"] },
        ativa: { type: "boolean", description: "Filtrar apenas recorrencias ativas ou inativas." },
      },
      required: [],
      additionalProperties: false,
    },
    strict: false,
  },
  {
    type: "function",
    name: "detalhar_recorrencia",
    description: "Consulta os detalhes de uma recorrencia especifica pelo ID, respeitando o acesso do usuario.",
    parameters: {
      type: "object",
      properties: {
        recorrenciaId: { type: "string", description: "ID da recorrencia." },
      },
      required: ["recorrenciaId"],
      additionalProperties: false,
    },
    strict: false,
  },
  {
    type: "function",
    name: "consultar_conta_conjunta",
    description: "Consulta se o usuario possui conta conjunta ativa e os integrantes vinculados.",
    parameters: {
      type: "object",
      properties: {},
      required: [],
      additionalProperties: false,
    },
    strict: false,
  },

  // --- Operações de Gastos & Receitas ---
  {
    type: "function",
    name: "criar_gasto",
    description: "Cria e cadastra um novo gasto ou receita para o usuario no NossoSaldo. Permite compras a vista ou parceladas (1 a 48 parcelas) e vinculacao a cartao de credito ou categoria.",
    parameters: {
      type: "object",
      properties: {
        descricao: { type: "string", description: "Nome ou descricao do gasto/receita." },
        valor: { type: "number", description: "Valor monetario positivo em reais." },
        tipo: { type: "string", enum: ["despesa", "receita"], description: "Tipo do lancamento (padrao: despesa)." },
        dataVencimento: { type: "string", description: "Data de vencimento no formato YYYY-MM-DD." },
        categoria: { type: "string", description: "Nome da categoria." },
        cartao: { type: "string", description: "Nome do cartao de credito." },
        numeroParcelas: { type: "integer", minimum: 1, maximum: 48, description: "Quantidade de parcelas entre 1 e 48 (padrao: 1)." },
        observacao: { type: "string", description: "Observacao adicional opcional." },
        status: { type: "string", enum: ["pendente", "pago"], description: "Status inicial (padrao: pendente)." },
        dataPagamento: { type: "string", description: "Data do pagamento YYYY-MM-DD quando status for pago." },
      },
      required: ["descricao", "valor"],
      additionalProperties: false,
    },
    strict: false,
  },
  {
    type: "function",
    name: "alterar_gasto",
    description: "Altera dados de um gasto proprio do usuario (descricao, valor, data de vencimento ou categoria). Nao altera lancamentos recorrentes nem de outros usuarios.",
    parameters: {
      type: "object",
      properties: {
        gastoId: { type: "string", description: "ID do gasto se conhecido." },
        buscaDescricao: { type: "string", description: "Nome ou parte da descricao do gasto a ser alterado." },
        novoValor: { type: "number", description: "Novo valor positivo em reais." },
        novaDescricao: { type: "string", description: "Nova descricao ou nome do gasto." },
        novaDataVencimento: { type: "string", description: "Nova data de vencimento no formato YYYY-MM-DD." },
        novaCategoria: { type: "string", description: "Novo nome da categoria." },
      },
      required: [],
      additionalProperties: false,
    },
    strict: false,
  },
  {
    type: "function",
    name: "pagar_gasto",
    description: "Realiza o pagamento e liquidacao de um gasto pendente do proprio usuario.",
    parameters: {
      type: "object",
      properties: {
        gastoId: { type: "string", description: "ID do gasto a ser pago." },
        buscaDescricao: { type: "string", description: "Nome ou parte da descricao do gasto a ser pago." },
        dataPagamento: { type: "string", description: "Data do pagamento no formato YYYY-MM-DD." },
      },
      required: [],
      additionalProperties: false,
    },
    strict: false,
  },
  {
    type: "function",
    name: "desfazer_pagamento_gasto",
    description: "Desfaz o pagamento de um gasto previamente quitado do proprio usuario, retornando-o ao status pendente.",
    parameters: {
      type: "object",
      properties: {
        gastoId: { type: "string", description: "ID do gasto." },
        buscaDescricao: { type: "string", description: "Nome ou parte da descricao do gasto." },
      },
      required: [],
      additionalProperties: false,
    },
    strict: false,
  },
  {
    type: "function",
    name: "excluir_gasto",
    description: "Exclui um gasto unico ou parcelado do proprio usuario. Para lancamentos recorrentes, orienta usar a tela.",
    parameters: {
      type: "object",
      properties: {
        gastoId: { type: "string", description: "ID do gasto." },
        buscaDescricao: { type: "string", description: "Nome ou parte da descricao do gasto a excluir." },
      },
      required: [],
      additionalProperties: false,
    },
    strict: false,
  },

  // --- Categorias & Tetos Orçamentários ---
  {
    type: "function",
    name: "monitorar_categorias",
    description: "Monitora os gastos de cada categoria contra seus tetos orcamentarios configurados no periodo, identificando alertas de 60%, 80% e 100%.",
    parameters: {
      type: "object",
      properties: {
        de: { type: "string", description: "Data inicial YYYY-MM-DD." },
        ate: { type: "string", description: "Data final YYYY-MM-DD." },
        nivelMinimo: { type: "integer", enum: [60, 80, 100] },
        apenasAlertas: { type: "boolean" },
        categoria: { type: "string" },
        responsavel: { type: "string" },
      },
      required: [],
      additionalProperties: false,
    },
    strict: false,
  },
  {
    type: "function",
    name: "listar_categorias",
    description: "Lista todas as categorias disponiveis no sistema com nomes, icones, cores e tetos orcamentarios.",
    parameters: {
      type: "object",
      properties: {},
      required: [],
      additionalProperties: false,
    },
    strict: false,
  },
  {
    type: "function",
    name: "criar_categoria",
    description: "Cria uma nova categoria para organizar gastos e receitas no NossoSaldo.",
    parameters: {
      type: "object",
      properties: {
        descricao: { type: "string" },
        teto: { type: "number" },
        cor: { type: "string" },
        icone: { type: "string" },
      },
      required: ["descricao"],
      additionalProperties: false,
    },
    strict: false,
  },
  {
    type: "function",
    name: "alterar_categoria",
    description: "Altera nome, cor, icone ou teto orcamentario de uma categoria existente.",
    parameters: {
      type: "object",
      properties: {
        categoriaId: { type: "string" },
        nomeAtual: { type: "string" },
        buscaDescricao: { type: "string" },
        novaDescricao: { type: "string" },
        novoTeto: { type: "number" },
        teto: { type: "number" },
        novaCor: { type: "string" },
        novoIcone: { type: "string" },
      },
      required: [],
      additionalProperties: false,
    },
    strict: false,
  },

  // --- Cartões de Crédito & Faturas ---
  {
    type: "function",
    name: "consultar_cartoes",
    description: "Consulta todos os cartoes de credito disponiveis para o usuario (proprios e da conta conjunta ativa).",
    parameters: {
      type: "object",
      properties: {},
      required: [],
      additionalProperties: false,
    },
    strict: false,
  },
  {
    type: "function",
    name: "consultar_faturas_cartao",
    description: "Consulta as faturas de cartao de credito por periodo ou status (aberta, fechada, paga, futura).",
    parameters: {
      type: "object",
      properties: {
        cartao: { type: "string" },
        status: { type: "string", enum: ["aberta", "fechada", "paga", "futura"] },
      },
      required: [],
      additionalProperties: false,
    },
    strict: false,
  },
  {
    type: "function",
    name: "consultar_gastos_fatura",
    description: "Consulta os lancamentos autorizados pertencentes a uma fatura especifica de cartao de credito.",
    parameters: {
      type: "object",
      properties: {
        faturaId: { type: "string" },
        cartao: { type: "string" },
        competencia: { type: "string", description: "Competencia no formato YYYY-MM." },
      },
      required: [],
      additionalProperties: false,
    },
    strict: false,
  },
  {
    type: "function",
    name: "pagar_fatura_cartao",
    description: "Efetua o pagamento total de uma fatura de cartao de credito (proprio ou do parceiro da conta conjunta ativa).",
    parameters: {
      type: "object",
      properties: {
        faturaId: { type: "string" },
        cartao: { type: "string" },
        competencia: { type: "string", description: "Competencia YYYY-MM." },
        dataPagamento: { type: "string", description: "Data YYYY-MM-DD." },
      },
      required: [],
      additionalProperties: false,
    },
    strict: false,
  },
  {
    type: "function",
    name: "reabrir_fatura_cartao",
    description: "Reabre uma fatura de cartao de credito fechada ou paga (proprio ou do parceiro da conta conjunta ativa).",
    parameters: {
      type: "object",
      properties: {
        faturaId: { type: "string" },
        cartao: { type: "string" },
        competencia: { type: "string", description: "Competencia YYYY-MM." },
      },
      required: [],
      additionalProperties: false,
    },
    strict: false,
  },
];
