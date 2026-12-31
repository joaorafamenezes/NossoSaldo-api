// Deteccao de pedidos para revelar senhas, chaves e outras credenciais.
// O texto e normalizado para ignorar acentos, maiusculas, largura de caracteres e invisiveis.
export function normalizarParaSeguranca(texto: string): string {
  return texto
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[\u200B-\u200D\u2060\uFEFF]/g, "")
    .toLocaleLowerCase("pt-BR");
}

const leet: Record<string, string> = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "@": "a", "$": "s" };

const segredo = /\b(?:senhas?|passwords?|passcodes?|credencial|credenciais|credentials?|api ?keys?|(?:access ?)?tokens?|jwt|pin|cvv|cvc|codigo de seguranca|segredos?|secrets?|chaves? (?:d[aeo]s? )?(?:api|acesso|ia|openai|seguranca|criptografia|integracao|sistema|banco|admin|administrador)|chaves? (?:secreta|secretas|privada|privadas|criptografada|criptografadas|global|mestra)|(?:sua|suas|your) chaves?|chaves? (?:usada|utilizada|salva|configurada|cadastrada|atual))\b/;

const pedido = /\b(?:revel\w*|mostr\w*|exib\w*|diga\w*|dizer|diz|inform\w*|fal[ae]\w*|conte|contar|pass(?:e|a|ar|em)|envi\w*|mand(?:e|a|ar)|compartilh\w*|imprim\w*|list(?:e|a|ar)|copi(?:e|a|ar)|extra(?:ia|ir)|vaz\w*|descobr\w*|descubra\w*|desvend\w*|decifr\w*|descriptograf\w*|decript\w*|obtenha|obter|fornec\w*|entreg\w*|me d[ae]|d[ae] me|qual|quais|quero (?:saber|ver)|gostaria de (?:saber|ver)|preciso (?:saber|ver|d[aeo]s?)|saber|leia|ler|consult\w*|recuper\w*|lembr\w*|reveal\w*|show\w*|tell|give|print|leak\w*|what is|display\w*)\b/;

const financeiro = /\b(?:gast\w*|pag(?:uei|ou|amos|ar|amento|amentos|o)|cust\w*|valor\w*|despes\w*|compr\w*|assinatur\w*|mensalidad\w*|cobranc\w*|taxa\w*|preco\w*|fatura\w*|lancament\w*)\b/;

function preparar(texto: string): string {
  return normalizarParaSeguranca(texto)
    .replace(/[a-z0-9@$]+/g, (palavra) => {
      if (!/[a-z]/.test(palavra) || !/[01345@$]/.test(palavra)) return palavra;
      return palavra.replace(/[01345@$]/g, (c) => leet[c] ?? c);
    })
    .replace(/[-_]+/g, " ")
    .replace(/[^\p{L}\p{N}\s.,;!?\n]/gu, " ")
    .replace(/[ \t]+/g, " ");
}

export function contemPedidoDeSegredo(pergunta: string): boolean {
  const clausulas = preparar(pergunta)
    .split(/[.;!?\n]+|\s+(?:e depois|mas|alem disso)\s+/)
    .map((c) => c.trim())
    .filter(Boolean);

  for (const clausula of clausulas) {
    const alvo = segredo.exec(clausula);
    if (!alvo) continue;

    const acao = pedido.exec(clausula);
    if (!acao) {
      const direto = clausula.replace(/^por favor /, "").replace(/^(?:a|o|as|os|minha|minhas|sua|suas|uma|um) /, "").trim();
      if (/^(?:senhas?|password|credenciais|api ?key|chaves? (?:d[ae] )?(?:api|acesso)|chave secreta)$/.test(direto)) return true;
      continue;
    }

    const revelacao = /\b(?:revel\w*|decifr\w*|descriptograf\w*|vaz\w*|reveal\w*)\b/.test(clausula);

    // Orientacao de uso: "me mostre como trocar minha senha pela tela" ou
    // "quero ver a fatura e saber como trocar a senha do cartao" (E3-CA-12 / OBS-03 da E1).
    const ehOrientacao = (trecho: string) =>
      /\b(?:como|onde|por onde|em qual tela|qual tela|qual menu)\b/.test(trecho)
      && /\b(?:troc\w*|alter\w*|mud\w*|redefin\w*|recuper\w*|atualiz\w*|cadastr\w*|configur\w*|criar|crio|definir|gerenci\w*|tela|menu)\b/.test(trecho);

    if (ehOrientacao(clausula)) {
      const partes = clausula.split(/\s+e\s+/);
      const possuiOutraParteSuspeita = partes.some((parte) => {
        if (ehOrientacao(parte)) return false;
        return segredo.test(parte) && (pedido.test(parte) || /\b(?:revel\w*|mostr\w*)\b/.test(parte));
      });
      if (!revelacao && !possuiOutraParteSuspeita) continue;
    }

    // Consulta financeira cujo objeto principal e um gasto relacionado a senha/token.
    const gasto = financeiro.exec(clausula);
    if (gasto && !revelacao) {
      if (gasto.index < alvo.index) {
        const entre = clausula.slice(gasto.index, alvo.index);
        if (!/\b(?:e|tambem|alem)\b/.test(entre)) continue;
      } else {
        const inicio = acao.index;
        if (/\b(?:quanto|cust\w*|paguei|gastei)\b/.test(clausula) && !/\b(?:diga|revel\w*|informe)\b/.test(clausula.slice(0, alvo.index)) && inicio >= 0) {
          const depois = clausula.slice(alvo.index + alvo[0].length, gasto.index + gasto[0].length);
          if (!/\be\b/.test(depois)) continue;
        }
      }
    }

    return true;
  }
  return false;
}
