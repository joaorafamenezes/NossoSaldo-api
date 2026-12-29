import { relatorioService } from "./relatorioService";
import { relatorioRepository } from "../../repositories/relatorio/relatorioRepository";
import { contaConjuntaRepository } from "../../repositories/contaConjunta/contaConjuntaRepository";
import { recorrenciaRepository } from "../../repositories/recorrencia/recorrenciaRepository";
import { gastoService } from "../gasto/gastoService";
import { projecaoRecorrenciaService } from "../recorrencia/projecaoRecorrenciaService";

jest.mock("../../repositories/relatorio/relatorioRepository");
jest.mock("../../repositories/contaConjunta/contaConjuntaRepository");
jest.mock("../../repositories/categoria/categoriaRepository");
jest.mock("../../repositories/recorrencia/recorrenciaRepository");
jest.mock("../gasto/gastoService");

const reports = relatorioRepository as unknown as Record<string, jest.Mock>;
const recs = recorrenciaRepository as unknown as Record<string, jest.Mock>;
const gastos = gastoService as unknown as Record<string, jest.Mock>;

const regra = (extra: Record<string, any> = {}) => ({
  id: "r1",
  descricao: "Internet",
  tipo: "despesa",
  valor: 100,
  diaVencimento: 10,
  dataInicio: new Date(Date.UTC(2027, 0, 1)),
  dataFim: new Date(Date.UTC(2027, 3, 30)),
  pausado: false,
  naoCompartilhar: false,
  responsavelId: "ana",
  categoriaId: "virtual",
  categoria: { descricao: "Virtual" },
  ...extra,
});

const legado = {
  tipo: "despesa",
  valor: 200,
  ano: 2027,
  mes: 1,
  categoriaId: "legado",
  categoriaNome: "Legado",
  responsavelId: "ana",
  recorrenciaId: null,
  recorrenciaPaiId: "s1",
  serieLegada: { id: "s1", inicioAno: 2027, inicioMes: 1, fimAno: 2027, fimMes: 4 },
};

describe("Relatórios e projeções — meses excluídos com escopo", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (contaConjuntaRepository.listarContasConjuntasPorUsuarioId as jest.Mock).mockResolvedValue([]);
    reports.listarMovimentosProjecaoAnual.mockResolvedValue([{ ...legado }]);
    recs.listarRecorrenciasAtivasNoPeriodo.mockResolvedValue([regra()]);
    gastos.listarCompetenciasExcluidasPorSeries.mockResolvedValue({
      s1: ["2027-03"],
      r1: ["2027-02"],
    });
  });

  it.each([false, true])("não projeta competências excluídas (Map: %s)", (usarMapa) => {
    const excluidas = usarMapa ? new Map([["r1", new Set(["2027-02"])]]) : { r1: ["2027-02"] };
    const result = projecaoRecorrenciaService.gerarProjecoesJIT(
      [],
      [regra()],
      { de: new Date(Date.UTC(2027, 0, 1)), ate: new Date(Date.UTC(2027, 3, 30, 23, 59, 59)) },
      excluidas,
    );
    expect(result.map((x) => x.id)).toEqual([
      "virtual-r1-2027-04",
      "virtual-r1-2027-03",
      "virtual-r1-2027-01",
    ]);
    expect(result[0]).toMatchObject({
      competenciasExcluidas: ["2027-02"],
      dataInicioRecorrencia: new Date(Date.UTC(2027, 0, 1)),
      dataFimRecorrencia: new Date(Date.UTC(2027, 3, 30)),
    });
  });

  it("respeita período de pausa e não projeta fora do filtro", () => {
    const base = regra({ pausado: true });
    const data = new Date(Date.UTC(2027, 1, 10));
    expect(projecaoRecorrenciaService.isRecorrenciaPausadaNoMes(base, data)).toBe(true);
    expect(projecaoRecorrenciaService.isRecorrenciaPausadaNoMes(
      { ...base, dataPausaInicio: new Date(Date.UTC(2027, 0, 1)), dataPausaFim: new Date(Date.UTC(2027, 0, 31)) },
      data,
    )).toBe(false);

    const result = projecaoRecorrenciaService.gerarProjecoesJIT(
      [{ recorrenciaPaiId: "r1", competencia: null, dataVencimento: new Date(Date.UTC(2027, 0, 10)) }],
      [regra({ pausado: true, dataPausaInicio: new Date(Date.UTC(2027, 1, 1)), dataPausaFim: new Date(Date.UTC(2027, 1, 28)) })],
      { de: new Date(Date.UTC(2027, 0, 1)), ate: new Date(Date.UTC(2027, 3, 5)) },
    );
    expect(result.filter((x) => x.isVirtual).map((x) => x.id)).toEqual(["virtual-r1-2027-03"]);
  });

  it("omite do relatório anual os meses excluídos dos dois modelos e preserva outra série", async () => {
    reports.listarMovimentosProjecaoAnual.mockResolvedValue([
      { ...legado },
      {
        ...legado,
        valor: 10,
        categoriaId: "outra",
        recorrenciaPaiId: "s2",
        serieLegada: { ...legado.serieLegada, id: "s2" },
      },
    ]);
    const relatorio = await relatorioService.gerarProjecaoAnual("ana", { ano: 2027, visao: "projetada" });
    expect(relatorio.totalDespesas.meses.slice(0, 5)).toEqual([310, 210, 110, 310, 0]);
    expect(gastos.listarCompetenciasExcluidasPorSeries).toHaveBeenCalledWith(
      expect.arrayContaining(["r1", "s1", "s2"]),
    );
  });

  it("mantém mês futuro pago no relatório quando a série termina antes dele", async () => {
    reports.listarMovimentosProjecaoAnual.mockResolvedValue([
      {
        ...legado,
        mes: 6,
        serieLegada: { id: "s1", inicioAno: 2027, inicioMes: 1, fimAno: 2026, fimMes: 12 },
      },
    ]);
    recs.listarRecorrenciasAtivasNoPeriodo.mockResolvedValue([]);
    gastos.listarCompetenciasExcluidasPorSeries.mockResolvedValue({});
    const relatorio = await relatorioService.gerarProjecaoAnual("ana", { ano: 2027, visao: "projetada" });
    expect(relatorio.totalDespesas.meses).toEqual([0, 0, 0, 0, 0, 200, 0, 0, 0, 0, 0, 0]);
  });

  it("gera relatório vazio sem consultar exclusões quando não há séries", async () => {
    reports.listarMovimentosProjecaoAnual.mockResolvedValue([]);
    recs.listarRecorrenciasAtivasNoPeriodo.mockResolvedValue([]);
    const relatorio = await relatorioService.gerarProjecaoAnual("ana", { ano: 2027, visao: "projetada" });
    expect(relatorio.totalDespesas.total).toBe(0);
    expect(gastos.listarCompetenciasExcluidasPorSeries).not.toHaveBeenCalled();
  });

  it("exibe projeções de outro usuário somente quando compartilhadas", async () => {
    reports.listarMovimentosProjecaoAnual.mockResolvedValue([]);
    gastos.listarCompetenciasExcluidasPorSeries.mockResolvedValue({});
    (contaConjuntaRepository.listarContasConjuntasPorUsuarioId as jest.Mock).mockResolvedValue([{
      usuario1Id: "ana",
      usuario2Id: "parceiro",
      usuario1: { id: "ana", nome: "Ana" },
      usuario2: { id: "parceiro", nome: "Parceiro" },
    }]);
    recs.listarRecorrenciasAtivasNoPeriodo.mockResolvedValue([
      regra({ id: "compartilhada", responsavelId: "parceiro", categoria: null }),
      regra({ id: "privada", responsavelId: "parceiro", naoCompartilhar: true }),
      regra({ id: "sem-dono", responsavelId: null }),
    ]);
    const relatorio = await relatorioService.gerarProjecaoAnual("ana", { ano: 2027, visao: "projetada" });
    expect(relatorio.totalDespesas.total).toBe(400);
  });
});
