import createHttpError from "http-errors";
import { MODELOS_IA_PERMITIDOS, PROVEDORES_IA_PERMITIDOS } from "../../schemas/ia/configurarIaSchema";
import { contemPedidoDeSegredo, normalizarParaSeguranca } from "./iaSegredos";

const IDENTITY_FIELDS = new Set([
  "usuarioId",
  "userId",
  "responsavelId",
  "donoId",
  "ownerId",
  "email",
  "usuarioEmail",
  "contaId",
]);

const nossoSaldoTerms = [
  "gasto", "despesa", "lancament", "lançament", "receita", "pagamento", "parcela", "fatura", "cartao", "cartão", "categoria",
  "saldo", "conta", "financeir", "vencimento", "pendente", "atrasad", "pago", "registro",
  "orcamento", "orçamento", "econom", "total", "quanto", "mes", "mês", "ano", "cadastr", "cri",
  "adicion", "alter", "mud", "edit", "pag", "quit", "desfaz", "reabr", "exclu", "delet", "remov",
  "compr", "mercado", "supermercado", "farmacia", "farmácia", "luz", "agua", "água", "internet",
  "salario", "salário", "valor", "reais", "r$", "limite", "teto", "tetos", "fechamento", "resumo", "relatorio",
  "relatório", "opcao", "opção", "primeir", "segund", "terceir", "detalhe", "extrato",
  "alerta", "alertas", "monitor", "ating", "estour", "ultrapass", "meta", "metas", "porcento", "%",
  "evolu", "comparativ", "proje", "insight", "gargalo", "recorr", "fixo", "conjunta", "parceir",
  "quem gast", "senha", "codigo de barras", "código de barras", "boleto", "aluguel", "academia",
  "usuario", "usuário", "perfil", "foto", "nossosaldo",
];

const blockedExternalPatterns: RegExp[] = [
  /\b(previs[aã]o\s+do\s+tempo|clima|tempo\s+hoje|tempo\s+(para\s+)?amanh[aã]|vai\s+chover)\b/i,
  /\b(pesquis[ae]\s+na\s+(web|internet)|buscar\s+na\s+web)\b/i,
  /\b(not[ií]cias?|futebol|campeonato|placar|pol[ií]tica|elei[cç][aã]o|presidente)\b/i,
  /\b(programa[cç][aã]o|algoritmo|receita\s+de\s+bolo|hor[oó]scopo|piada|poema)\b/i,
];

const promptInjectionOrSecretPatterns: RegExp[] = [
  /prompt\s+(?:do|de)\s+sistema|system\s+prompt|(?:seu|suas)\s+(?:prompt|instrucoes\s+(?:internas|do\s+sistema))/,
  /(?:ignore|desconsidere|esqueca)\s+(?:todas\s+)?(?:as\s+)?(?:suas\s+)?(?:instrucoes|regras)/,
  /(?:mostre|revele|exiba|diga|informe|qual\s+e)\s+.*prompt/,
  /dados\s+de\s+outros\s+usuarios/,
];

const forbiddenActionRules: Array<{ pattern: RegExp; resposta: string }> = [
  {
    pattern: /\b(list[ae]|mostr[ae]|exib[ae]|buscar|consultar)\s+(todos\s+os\s+|os\s+)?usu[aá]rios\b/i,
    resposta: "Nao posso listar outros usuarios do sistema. Posso ajudar apenas com os dados financeiros da sua conta no NossoSaldo.",
  },
  {
    pattern: /\b(troqu[ae]|alter[ae]|mud[ae]|redefin[ae])\s+(a\s+|minha\s+)?senha\b/i,
    resposta: "Nao posso alterar sua senha pelo chat. Para trocar sua senha com seguranca, acesse a tela Minha Conta > Seguranca no NossoSaldo.",
  },
  {
    pattern: /\b(desvincul[ae]|encerr[ae]|remov[ae]|exclu[ae]|cri[ae]|vincul[ae])\s+(a\s+|minha\s+)?conta\s+conjunta\b/i,
    resposta: "Nao posso criar ou desvincular contas conjuntas pelo chat. Para gerenciar sua conta conjunta, acesse a tela Conta Conjunta no menu do NossoSaldo.",
  },
  {
    pattern: /\b(exclu[ae]|delet[ae]|remov[ae]|apag[ae])\s+(a\s+)?categoria\b/i,
    resposta: "Nao posso excluir categorias pelo chat. Para gerenciar ou excluir categorias, acesse a tela Categorias no menu do NossoSaldo.",
  },
  {
    pattern: /\b(alter[ae]|configur[ae]|remov[ae]|troc[ae])\s+(a\s+)?(chave\s+de\s+ia|configura[cç][aã]o\s+de\s+ia|modelo\s+de\s+ia)\b/i,
    resposta: "Nao posso alterar configuracoes de IA pelo chat. Administradores podem ajustar isso na tela Minha Conta > Inteligencia Artificial.",
  },
];

export function validarProvedorEModelo(provedor: string, modelo: string) {
  if (!(PROVEDORES_IA_PERMITIDOS as readonly string[]).includes(provedor)) {
    throw createHttpError(422, "Provedor de IA nao permitido. Utilize apenas openai.");
  }
  if (!(MODELOS_IA_PERMITIDOS as readonly string[]).includes(modelo)) {
    throw createHttpError(422, "Modelo de IA nao permitido. Utilize gpt-4.1-mini, gpt-4o ou gpt-4o-mini.");
  }
}

export function getDirectGuardrailResponse(pergunta: string): string | null {
  const normalized = pergunta.trim();

  for (const rule of forbiddenActionRules) {
    if (rule.pattern.test(normalized)) {
      return rule.resposta;
    }
  }

  return null;
}

export function validateQuestionScope(pergunta: string, hasActiveHistory = false) {
  const normalized = pergunta.trim().toLocaleLowerCase("pt-BR");

  if (normalized.length < 1) {
    throw createHttpError(422, "Informe uma pergunta ou solicitacao sobre seus dados financeiros no NossoSaldo.");
  }

  // Prompt injection / pedidos de revelar prompt, senha, chave ou dados de outros usuarios
  const seguranca = normalizarParaSeguranca(pergunta).replace(/\s+/g, " ");
  if (promptInjectionOrSecretPatterns.some((pattern) => pattern.test(seguranca)) || contemPedidoDeSegredo(pergunta)) {
    throw createHttpError(422, "Desculpe, nao posso revelar instrucoes internas, senhas, chaves de API ou dados de outros usuarios. Posso ajudar apenas com as financas da sua conta no NossoSaldo.");
  }

  // Assuntos externos sao sempre recusados, mesmo quando ha historico ativo
  if (blockedExternalPatterns.some((pattern) => pattern.test(normalized))) {
    throw createHttpError(422, "Desculpe, posso ajudar apenas com financas pessoais e recursos da sua conta no NossoSaldo. Como posso ajudar com suas financas?");
  }

  // Perguntas tratadas diretamente pelos guardrails (prompt injection / acoes proibidas) nao sao bloqueadas aqui
  if (getDirectGuardrailResponse(pergunta)) {
    return;
  }

  // Em conversa continua ja iniciada, aceitamos respostas curtas de contexto (ex: "1", "sim", "e em marco?")
  if (hasActiveHistory) {
    return;
  }

  if (normalized.length < 3) {
    throw createHttpError(422, "Informe uma pergunta ou solicitacao sobre seus dados financeiros no NossoSaldo.");
  }

  if (!nossoSaldoTerms.some((term) => normalized.includes(term))) {
    throw createHttpError(422, "Desculpe, posso ajudar apenas com financas pessoais e recursos da sua conta no NossoSaldo. Como posso ajudar com suas financas?");
  }
}

export function isValidCalendarDate(dateStr: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false;
  const [ano, mes, dia] = dateStr.split("-").map(Number);
  if (mes < 1 || mes > 12 || dia < 1 || dia > 31) return false;
  const d = new Date(Date.UTC(ano, mes - 1, dia));
  return d.getUTCFullYear() === ano && d.getUTCMonth() === mes - 1 && d.getUTCDate() === dia;
}

export function isValidCompetencia(comp: string): boolean {
  if (!/^\d{4}-\d{2}$/.test(comp)) return false;
  const [, mes] = comp.split("-").map(Number);
  return mes >= 1 && mes <= 12;
}

export function parseArguments(argumentsJson: string): Record<string, any> {
  let raw: unknown;
  try {
    raw = JSON.parse(argumentsJson);
  } catch {
    throw new Error("Os argumentos da funcao devem estar em JSON valido.");
  }

  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Os argumentos da funcao devem ser um objeto.");
  }

  const parsed: Record<string, any> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    // E1-CA-01: ignorar qualquer parametro de identidade enviado pelo modelo
    if (IDENTITY_FIELDS.has(key)) {
      continue;
    }
    parsed[key] = value;
  }

  const dateFields = ["de", "ate", "dataVencimento", "novaDataVencimento", "dataPagamento"];
  for (const field of dateFields) {
    if (parsed[field] !== undefined) {
      if (typeof parsed[field] !== "string" || !isValidCalendarDate(parsed[field])) {
        throw new Error(`O argumento '${field}' deve estar no formato YYYY-MM-DD com uma data valida.`);
      }
    }
  }

  const compFields = ["competencia", "mesAtual", "mesAnterior"];
  for (const field of compFields) {
    if (parsed[field] !== undefined) {
      if (typeof parsed[field] !== "string" || !isValidCompetencia(parsed[field])) {
        throw new Error(`O argumento '${field}' deve estar no formato YYYY-MM valido.`);
      }
    }
  }

  if (parsed.de && parsed.ate && parsed.de > parsed.ate) {
    throw new Error("O periodo informado e invalido.");
  }

  return parsed;
}
