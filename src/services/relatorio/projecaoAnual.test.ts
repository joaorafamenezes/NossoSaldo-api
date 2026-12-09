import { montarProjecaoAnual, MovimentoProjecaoAnual } from "./projecaoAnual";

function movimento(parcial: Partial<MovimentoProjecaoAnual> & Pick<MovimentoProjecaoAnual, "tipo" | "valor" | "ano" | "mes">): MovimentoProjecaoAnual {
  return {
    categoriaId: "cat-geral",
    categoriaNome: "Geral",
    responsavelId: "user-1",
    ...parcial,
  };
}

describe("montarProjecaoAnual", () => {
  it("calcula saldo de janeiro e saldo liquido do ano", () => {
    const relatorio = montarProjecaoAnual({
      ano: 2026,
      anoVigente: 2026,
      contaConjunta: null,
      movimentos: [
        movimento({ tipo: "receita", valor: 5000, ano: 2026, mes: 1, categoriaNome: "Salario", categoriaId: "cat-salario" }),
        movimento({ tipo: "despesa", valor: 3200, ano: 2026, mes: 1, categoriaNome: "Moradia", categoriaId: "cat-moradia" }),
      ],
    });

    expect(relatorio.saldo.meses[0]).toBe(1800);
    expect(relatorio.saldo.total).toBe(1800);
    expect(relatorio.totalReceitas.meses[0]).toBe(5000);
    expect(relatorio.totalDespesas.meses[0]).toBe(3200);
    expect(relatorio.despesas[0].categoria).toBe("Moradia");
    expect(relatorio.receitas[0].categoria).toBe("Salario");
  });

  it("destaca saldo negativo e soma centavos sem erro de ponto flutuante", () => {
    const relatorio = montarProjecaoAnual({
      ano: 2026,
      anoVigente: 2026,
      contaConjunta: null,
      movimentos: [
        movimento({ tipo: "receita", valor: 0.1, ano: 2026, mes: 2 }),
        movimento({ tipo: "despesa", valor: 0.2, ano: 2026, mes: 2 }),
      ],
    });

    expect(relatorio.saldo.meses[1]).toBe(-0.1);
    expect(relatorio.saldo.total).toBe(-0.1);
    expect(relatorio.totalDespesas.meses[1]).toBe(0.2);
  });

  it("omite categoria zerada, ordena pelo nome e repete categoria com receita e despesa", () => {
    const relatorio = montarProjecaoAnual({
      ano: 2026,
      anoVigente: 2026,
      contaConjunta: null,
      movimentos: [
        movimento({ tipo: "despesa", valor: 10, ano: 2026, mes: 3, categoriaId: "cat-moradia", categoriaNome: "Moradia" }),
        movimento({ tipo: "receita", valor: 4, ano: 2026, mes: 3, categoriaId: "cat-moradia", categoriaNome: "Moradia" }),
        movimento({ tipo: "despesa", valor: 2, ano: 2026, mes: 4, categoriaId: "cat-agua", categoriaNome: "Água" }),
      ],
    });

    expect(relatorio.despesas.map((linha) => linha.categoria)).toEqual(["Água", "Moradia"]);
    expect(relatorio.receitas.map((linha) => linha.categoria)).toEqual(["Moradia"]);
    expect(relatorio.saldo.meses[2]).toBe(-6);
  });

  it("inclui anos vazios entre o primeiro movimento e o ano vigente", () => {
    const relatorio = montarProjecaoAnual({
      ano: 2025,
      anoVigente: 2026,
      contaConjunta: null,
      movimentos: [
        movimento({ tipo: "despesa", valor: 10, ano: 2024, mes: 1 }),
        movimento({ tipo: "despesa", valor: 10, ano: 2026, mes: 6 }),
      ],
    });

    expect(relatorio.anosDisponiveis).toEqual([2024, 2025, 2026]);
    expect(relatorio.semMovimentacaoNoAno).toBe(true);
    expect(relatorio.semMovimentacaoNosFiltros).toBe(false);
    expect(relatorio.saldo.total).toBe(0);
    expect(relatorio.receitas).toEqual([]);
    expect(relatorio.despesas).toEqual([]);
  });

  it("filtra uma categoria e marca filtro vazio sem dizer que o ano inteiro esta vazio", () => {
    const base = {
      ano: 2026,
      anoVigente: 2026,
      contaConjunta: null,
      movimentos: [
        movimento({ tipo: "despesa", valor: 80, ano: 2026, mes: 1, categoriaId: "cat-moradia", categoriaNome: "Moradia" }),
        movimento({ tipo: "receita", valor: 20, ano: 2026, mes: 1, categoriaId: "cat-moradia", categoriaNome: "Moradia" }),
        movimento({ tipo: "despesa", valor: 5, ano: 2026, mes: 2, categoriaId: "cat-lazer", categoriaNome: "Lazer" }),
      ],
    };

    const moradia = montarProjecaoAnual({ ...base, categoriaId: "cat-moradia" });
    expect(moradia.despesas).toHaveLength(1);
    expect(moradia.receitas).toHaveLength(1);
    expect(moradia.saldo.total).toBe(-60);
    expect(moradia.categoriasDisponiveis.map((categoria) => categoria.nome)).toEqual(["Lazer", "Moradia"]);

    const inexistenteNoRecorte = montarProjecaoAnual({ ...base, categoriaId: "cat-sem-valor" });
    expect(inexistenteNoRecorte.semMovimentacaoNoAno).toBe(false);
    expect(inexistenteNoRecorte.semMovimentacaoNosFiltros).toBe(true);
    expect(inexistenteNoRecorte.saldo.total).toBe(0);
  });

  it("recalcula categorias pelo responsavel e preserva a faixa de anos", () => {
    const relatorio = montarProjecaoAnual({
      ano: 2026,
      anoVigente: 2026,
      responsavelId: "user-2",
      contaConjunta: {
        membros: [
          { id: "user-1", nome: "Joao" },
          { id: "user-2", nome: "Maria" },
        ],
      },
      movimentos: [
        movimento({ tipo: "despesa", valor: 30, ano: 2024, mes: 1, responsavelId: "user-1", categoriaId: "cat-a", categoriaNome: "Antiga" }),
        movimento({ tipo: "despesa", valor: 70, ano: 2026, mes: 8, responsavelId: "user-1", categoriaId: "cat-joao", categoriaNome: "Transporte" }),
        movimento({ tipo: "receita", valor: 100, ano: 2026, mes: 8, responsavelId: "user-2", categoriaId: "cat-maria", categoriaNome: "Salario" }),
      ],
    });

    expect(relatorio.anosDisponiveis).toEqual([2024, 2025, 2026]);
    expect(relatorio.categoriasDisponiveis).toEqual([{ id: "cat-maria", nome: "Salario" }]);
    expect(relatorio.receitas[0].total).toBe(100);
    expect(relatorio.despesas).toEqual([]);
    expect(relatorio.saldo.meses[7]).toBe(100);
  });

  it("mantem a grade atual quando a visao projetada e informada", () => {
    const movimentos = aluguelDoAno(2026);
    const semVisao = montarProjecaoAnual({
      ano: 2026,
      anoVigente: 2026,
      contaConjunta: null,
      movimentos,
    });
    const projetada = montarProjecaoAnual({
      ano: 2026,
      anoVigente: 2026,
      contaConjunta: null,
      movimentos,
      visao: "projetada",
      referencia: { ano: 2026, mes: 6 },
    });

    expect(projetada.totalDespesas).toEqual(semVisao.totalDespesas);
    expect(projetada.totalDespesas.total).toBe(18000);
  });

  it("na realizada de junho soma so ate o mes corrente, inclusive o pendente de junho", () => {
    const relatorio = montarProjecaoAnual({
      ano: 2026,
      anoVigente: 2026,
      contaConjunta: null,
      visao: "realizada",
      referencia: { ano: 2026, mes: 6 },
      movimentos: aluguelDoAno(2026),
    });

    expect(relatorio.totalDespesas.meses.slice(0, 6)).toEqual([1500, 1500, 1500, 1500, 1500, 1500]);
    expect(relatorio.totalDespesas.meses.slice(6)).toEqual([0, 0, 0, 0, 0, 0]);
    expect(relatorio.totalDespesas.total).toBe(9000);
    expect(relatorio.despesas[0].meses[5]).toBe(1500);
    expect(relatorio.despesas[0].meses[7]).toBe(0);
  });

  it("deixa agosto de fora da realizada de junho mesmo quando o valor ja foi pago", () => {
    const realizada = montarProjecaoAnual({
      ano: 2026,
      anoVigente: 2026,
      contaConjunta: null,
      visao: "realizada",
      referencia: { ano: 2026, mes: 6 },
      movimentos: [movimento({ tipo: "despesa", valor: 1500, ano: 2026, mes: 8, categoriaId: "cat-moradia", categoriaNome: "Moradia" })],
    });
    const projetada = montarProjecaoAnual({
      ano: 2026,
      anoVigente: 2026,
      contaConjunta: null,
      visao: "projetada",
      referencia: { ano: 2026, mes: 6 },
      movimentos: [movimento({ tipo: "despesa", valor: 1500, ano: 2026, mes: 8, categoriaId: "cat-moradia", categoriaNome: "Moradia" })],
    });

    expect(realizada.totalDespesas.meses[7]).toBe(0);
    expect(realizada.totalDespesas.total).toBe(0);
    expect(realizada.despesas).toEqual([]);
    expect(realizada.semMovimentacaoNoAno).toBe(true);
    expect(projetada.totalDespesas.meses[7]).toBe(1500);
  });

  it("em janeiro deixa marco de fora da realizada e dentro da projetada", () => {
    const movimentos = [movimento({ tipo: "despesa", valor: 1500, ano: 2026, mes: 3, categoriaId: "cat-moradia", categoriaNome: "Moradia" })];
    const realizada = montarProjecaoAnual({
      ano: 2026,
      anoVigente: 2026,
      contaConjunta: null,
      visao: "realizada",
      referencia: { ano: 2026, mes: 1 },
      movimentos,
    });
    const projetada = montarProjecaoAnual({
      ano: 2026,
      anoVigente: 2026,
      contaConjunta: null,
      visao: "projetada",
      movimentos,
    });

    expect(realizada.totalDespesas.meses[2]).toBe(0);
    expect(realizada.semMovimentacaoNoAno).toBe(true);
    expect(projetada.totalDespesas.meses[2]).toBe(1500);
  });

  it("aplica o mesmo corte de mes a uma receita futura", () => {
    const movimentos = [movimento({ tipo: "receita", valor: 4000, ano: 2026, mes: 9, categoriaId: "cat-salario", categoriaNome: "Salario" })];
    const realizada = montarProjecaoAnual({
      ano: 2026,
      anoVigente: 2026,
      contaConjunta: null,
      visao: "realizada",
      referencia: { ano: 2026, mes: 6 },
      movimentos,
    });
    const projetada = montarProjecaoAnual({
      ano: 2026,
      anoVigente: 2026,
      contaConjunta: null,
      movimentos,
    });

    expect(realizada.totalReceitas.total).toBe(0);
    expect(realizada.receitas).toEqual([]);
    expect(projetada.totalReceitas.meses[8]).toBe(4000);
  });

  it("zera a realizada de um ano futuro e preserva os anos disponiveis", () => {
    const relatorio = montarProjecaoAnual({
      ano: 2027,
      anoVigente: 2026,
      contaConjunta: null,
      visao: "realizada",
      referencia: { ano: 2026, mes: 6 },
      movimentos: [
        movimento({ tipo: "despesa", valor: 10, ano: 2024, mes: 1 }),
        movimento({ tipo: "despesa", valor: 1500, ano: 2027, mes: 3, categoriaId: "cat-moradia", categoriaNome: "Moradia" }),
      ],
    });

    expect(relatorio.anosDisponiveis).toEqual([2024, 2025, 2026, 2027]);
    expect(relatorio.semMovimentacaoNoAno).toBe(true);
    expect(relatorio.totalDespesas.total).toBe(0);
    expect(relatorio.categoriasDisponiveis).toEqual([]);
  });

  it("em dezembro a realizada do ano vigente coincide com a projetada", () => {
    const movimentos = aluguelDoAno(2026);
    const realizada = montarProjecaoAnual({
      ano: 2026,
      anoVigente: 2026,
      contaConjunta: null,
      visao: "realizada",
      referencia: { ano: 2026, mes: 12 },
      movimentos,
    });
    const projetada = montarProjecaoAnual({
      ano: 2026,
      anoVigente: 2026,
      contaConjunta: null,
      visao: "projetada",
      referencia: { ano: 2026, mes: 12 },
      movimentos,
    });

    expect(realizada.totalDespesas).toEqual(projetada.totalDespesas);
    expect(realizada.totalDespesas.total).toBe(18000);
  });

  it("tira da realizada a categoria que so existe em mes futuro", () => {
    const relatorio = montarProjecaoAnual({
      ano: 2026,
      anoVigente: 2026,
      contaConjunta: null,
      visao: "realizada",
      referencia: { ano: 2026, mes: 6 },
      categoriaId: "cat-lazer",
      movimentos: [
        movimento({ tipo: "despesa", valor: 80, ano: 2026, mes: 3, categoriaId: "cat-moradia", categoriaNome: "Moradia" }),
        movimento({ tipo: "despesa", valor: 40, ano: 2026, mes: 8, categoriaId: "cat-lazer", categoriaNome: "Lazer" }),
      ],
    });

    expect(relatorio.categoriasDisponiveis).toEqual([{ id: "cat-moradia", nome: "Moradia" }]);
    expect(relatorio.semMovimentacaoNoAno).toBe(false);
    expect(relatorio.semMovimentacaoNosFiltros).toBe(true);
    expect(relatorio.despesas).toEqual([]);
  });
});

function aluguelDoAno(ano: number): MovimentoProjecaoAnual[] {
  return Array.from({ length: 12 }, (_, indice) =>
    movimento({
      tipo: "despesa",
      valor: 1500,
      ano,
      mes: indice + 1,
      categoriaId: "cat-moradia",
      categoriaNome: "Moradia",
    }),
  );
}
