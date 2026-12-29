import { relatorioRepository } from "../../repositories/relatorio/relatorioRepository";
import { contaConjuntaRepository } from "../../repositories/contaConjunta/contaConjuntaRepository";
import { categoriaRepository } from "../../repositories/categoria/categoriaRepository";
import { recorrenciaRepository } from "../../repositories/recorrencia/recorrenciaRepository";
import { MovimentoProjecaoPersistido } from "../../ports/outbound/relatorioRepositoryPort";
import createHttpError from "http-errors";
import { gastoService } from "../gasto/gastoService";
import { projecaoRecorrenciaService } from "../recorrencia/projecaoRecorrenciaService";
import { montarProjecaoAnual, VisaoProjecaoAnual } from "./projecaoAnual";

type RelatorioComparativoMensalItem = {
    referencia: string;
    total_despesa: number | string;
    total_receita: number | string;
};

type RelatorioQuemGastaMaisItem = {
    usuario_id: string;
    total_gasto: number | string;
};

function ocorrenciaVirtualVisivel(
    ocorrencia: { responsavelId?: string; naoCompartilhar?: boolean },
    usuarioLogadoId: string,
    contaConjunta: boolean,
) {
    if (!ocorrencia.responsavelId) {
        return false;
    }

    if (ocorrencia.responsavelId === usuarioLogadoId) {
        return true;
    }

    return contaConjunta && !ocorrencia.naoCompartilhar;
}

function acrescentarOcorrenciasVirtuais(
    movimentos: MovimentoProjecaoPersistido[],
    recorrencias: any[],
    ano: number,
    usuarioLogadoId: string,
    contaConjunta: boolean,
    competenciasExcluidas: Record<string, string[]> = {},
) {
    const gastosFisicos = movimentos
        .filter((movimento) => movimento.recorrenciaId || movimento.recorrenciaPaiId)
        .map((movimento) => ({
            recorrenciaId: movimento.recorrenciaId,
            recorrenciaPaiId: movimento.recorrenciaPaiId,
            competencia: new Date(Date.UTC(movimento.ano, movimento.mes - 1, 1, 12, 0, 0, 0)),
        }));
    const combinados = projecaoRecorrenciaService.gerarProjecoesJIT(
        gastosFisicos,
        recorrencias,
        {
            de: new Date(Date.UTC(ano, 0, 1, 0, 0, 0, 0)),
            ate: new Date(Date.UTC(ano, 11, 31, 23, 59, 59, 999)),
        },
        competenciasExcluidas,
    );

    for (const ocorrencia of combinados) {
        if (!ocorrencia.isVirtual || !ocorrenciaVirtualVisivel(ocorrencia, usuarioLogadoId, contaConjunta)) {
            continue;
        }

        if (ocorrencia.tipo !== "receita" && ocorrencia.tipo !== "despesa") {
            continue;
        }

        const competencia = ocorrencia.competencia ? new Date(ocorrencia.competencia) : null;
        if (!competencia || Number.isNaN(competencia.getTime()) || competencia.getUTCFullYear() !== ano) {
            continue;
        }

        movimentos.push({
            tipo: ocorrencia.tipo,
            valor: Number(ocorrencia.valor),
            ano,
            mes: competencia.getUTCMonth() + 1,
            categoriaId: ocorrencia.categoriaId,
            categoriaNome: ocorrencia.categoriaDescricao || "Sem categoria",
            responsavelId: ocorrencia.responsavelId,
        });
    }
}

function indiceMes(ano: number, mes: number): number {
    return ano * 12 + mes;
}

function acrescentarSeriesLegadas(
    movimentos: MovimentoProjecaoPersistido[],
    ano: number,
    competenciasExcluidas: Record<string, string[]> = {},
): number {
    const series = new Map<string, MovimentoProjecaoPersistido[]>();

    for (const movimento of movimentos) {
        if (!movimento.serieLegada) {
            continue;
        }

        const membros = series.get(movimento.serieLegada.id) ?? [];
        membros.push(movimento);
        series.set(movimento.serieLegada.id, membros);
    }

    let acrescentados = 0;

    for (const membros of series.values()) {
        const modelo = membros.reduce((atual, candidato) => (
            indiceMes(candidato.ano, candidato.mes) >= indiceMes(atual.ano, atual.mes) ? candidato : atual
        ));
        const limites = modelo.serieLegada;
        if (!limites) {
            continue;
        }

        const inicio = membros.reduce((menor, membro) => {
            const serie = membro.serieLegada;
            if (!serie) {
                return menor;
            }
            return indiceMes(serie.inicioAno, serie.inicioMes) < indiceMes(menor.inicioAno, menor.inicioMes) ? serie : menor;
        }, limites);
        const ocupados = new Set(
            membros.filter((membro) => membro.ano === ano).map((membro) => membro.mes),
        );
        const inicioIndice = indiceMes(inicio.inicioAno, inicio.inicioMes);
        const fimIndice = limites.fimAno && limites.fimMes ? indiceMes(limites.fimAno, limites.fimMes) : null;

        const excluidosSerie = new Set(competenciasExcluidas[limites.id] ?? []);

        for (let mes = 1; mes <= 12; mes += 1) {
            const indice = indiceMes(ano, mes);
            const mesKey = `${ano}-${String(mes).padStart(2, "0")}`;
            if (
                indice < inicioIndice ||
                (fimIndice !== null && indice > fimIndice) ||
                ocupados.has(mes) ||
                excluidosSerie.has(mesKey)
            ) {
                continue;
            }

            movimentos.push({
                tipo: modelo.tipo,
                valor: modelo.valor,
                ano,
                mes,
                categoriaId: modelo.categoriaId,
                categoriaNome: modelo.categoriaNome,
                responsavelId: modelo.responsavelId,
                recorrenciaPaiId: limites.id,
            });
            acrescentados += 1;
        }
    }

    return acrescentados;
}

class RelatorioService{
    async gerarRelatorioEvolucaoMensal(de: string, ate: string, userId: string){
        const dataDe = new Date(de);
        const dataAte = new Date(ate);

        dataAte.setHours(23, 59, 59, 999)

        await gastoService.gerarGastosRecorrentesPorPeriodo(userId, dataDe, dataAte);

        return await relatorioRepository.gerarRelatorioEvolucaoMensal(dataDe, dataAte, userId);
    }

    async gerarRelatorioComparativoMensal(mesAtual: string, mesAnterior: string, userId: string){
        const dataMesAtual = new Date(mesAtual);
        const dataMesAnterior = new Date(mesAnterior);

        dataMesAtual.setHours(23, 59, 59, 999)

        await gastoService.gerarGastosRecorrentesPorPeriodo(userId, dataMesAnterior, dataMesAtual);

        const relatorio = await relatorioRepository.gerarRelatorioComparativoMensal(
            dataMesAtual,
            dataMesAnterior,
            userId
        ) as RelatorioComparativoMensalItem[];

        const referenciaMesAtual = mesAtual.slice(0, 7);
        const referenciaMesAnterior = mesAnterior.slice(0, 7);

        const registroMesAtual = relatorio.find((item: any) => item.referencia === referenciaMesAtual);
        const registroMesAnterior = relatorio.find((item: any) => item.referencia === referenciaMesAnterior);

        const totalMesAtual = Number(registroMesAtual?.total_despesa ?? 0);
        const totalMesAnterior = Number(registroMesAnterior?.total_despesa ?? 0);

        const variacaoCalculada = totalMesAnterior === 0
            ? (totalMesAtual > 0 ? 100 : 0)
            : ((totalMesAtual - totalMesAnterior) / totalMesAnterior) * 100;

        const variacaoFormatada = `${variacaoCalculada >= 0 ? "+" : ""}${variacaoCalculada.toFixed(1)}%`;

        return {
            mesAtual: totalMesAtual,
            mesAnterior: totalMesAnterior,
            variacao: variacaoFormatada,
        };
    }

    async gerarRelatorioTopCategoria(de: string, ate: string, userId: string){
        const dataDe = new Date(de);
        const dataAte = new Date(ate);

        dataAte.setHours(23, 59, 59, 999)

        await gastoService.gerarGastosRecorrentesPorPeriodo(userId, dataDe, dataAte);

        return await relatorioRepository.gerarRelatorioTopCategoria(dataDe, dataAte, userId);
    }

    async gerarRelatorioQuemGastaMais(de: string, ate: string, userId: string) {
        const dataDe = new Date(de);
        const dataAte = new Date(ate);
        dataAte.setHours(23, 59, 59, 999);

        const contasConjuntas = await contaConjuntaRepository.listarContasConjuntasPorUsuarioId(userId);
        const contaConjuntaAtiva = contasConjuntas[0];

        if (!contaConjuntaAtiva) {
            throw createHttpError(404, "Usuario nao possui conta conjunta ativa.");
        }

        await gastoService.gerarGastosRecorrentesPorPeriodo(contaConjuntaAtiva.usuario1Id, dataDe, dataAte);
        await gastoService.gerarGastosRecorrentesPorPeriodo(contaConjuntaAtiva.usuario2Id, dataDe, dataAte);

        const totais = await relatorioRepository.gerarRelatorioQuemGastaMais(
            dataDe,
            dataAte,
            userId,
            contaConjuntaAtiva.usuario1Id,
            contaConjuntaAtiva.usuario2Id,
        ) as RelatorioQuemGastaMaisItem[];

        const participantes = [
            {
                nome: contaConjuntaAtiva.usuario1.nome,
                id: contaConjuntaAtiva.usuario1.id,
                total: 0,
            },
            {
                nome: contaConjuntaAtiva.usuario2.nome,
                id: contaConjuntaAtiva.usuario2.id,
                total: 0,
            },
        ].map((participante) => {
            const totalEncontrado = totais.find((item) => item.usuario_id === participante.id);

            return {
                ...participante,
                total: Number(totalEncontrado?.total_gasto ?? 0),
            };
        });

        const totalGeral = participantes.reduce((acumulador, participante) => acumulador + participante.total, 0);
        const ranking = participantes
            .map((participante) => ({
                nome: participante.nome,
                total: participante.total,
                percentual: totalGeral > 0
                    ? Math.round((participante.total / totalGeral) * 100)
                    : 0,
            }))
            .sort((primeiro, segundo) => segundo.total - primeiro.total);

        return {
            usuario1: ranking[0],
            usuario2: ranking[1],
        };
    }

    async gerarProjecaoAnual(
        usuarioId: string,
        filtros: { ano?: number; categoriaId?: string; responsavelId?: string; visao?: VisaoProjecaoAnual } = {},
    ) {
        const agora = new Date();
        const anoVigente = agora.getUTCFullYear();
        const ano = filtros.ano ?? anoVigente;

        if (!Number.isInteger(ano) || ano < 1900 || ano > 9999) {
            throw createHttpError(400, "O parametro 'ano' e invalido.");
        }

        const contasConjuntas = await contaConjuntaRepository.listarContasConjuntasPorUsuarioId(usuarioId);
        const contaConjuntaAtiva = contasConjuntas[0];
        let responsavelId = filtros.responsavelId;

        if (contaConjuntaAtiva) {
            const membros = [contaConjuntaAtiva.usuario1Id, contaConjuntaAtiva.usuario2Id];
            if (responsavelId && !membros.includes(responsavelId)) {
                throw createHttpError(400, "Responsavel invalido para este relatorio.");
            }
        } else if (responsavelId && responsavelId !== usuarioId) {
            throw createHttpError(400, "Responsavel invalido para este relatorio.");
        } else {
            responsavelId = undefined;
        }

        if (filtros.categoriaId) {
            const categoria = await categoriaRepository.buscarCategoriaPorId(filtros.categoriaId);
            if (!categoria) {
                throw createHttpError(400, "Categoria nao encontrada.");
            }
        }

        const responsavelIds = contaConjuntaAtiva
            ? [contaConjuntaAtiva.usuario1Id, contaConjuntaAtiva.usuario2Id]
            : [usuarioId];
        const movimentos = await relatorioRepository.listarMovimentosProjecaoAnual({
            usuarioLogadoId: usuarioId,
            responsavelIds,
            contaConjunta: Boolean(contaConjuntaAtiva),
        });
        const recorrencias = await recorrenciaRepository.listarRecorrenciasAtivasNoPeriodo(
            responsavelIds,
            new Date(Date.UTC(ano, 0, 1, 0, 0, 0, 0)),
            new Date(Date.UTC(ano, 11, 31, 23, 59, 59, 999)),
        );
        const seriesIdsParaExclusoes = Array.from(new Set([
            ...recorrencias.map((r: any) => r.id),
            ...movimentos.map((m) => m.serieLegada?.id).filter(Boolean) as string[],
            ...movimentos.map((m) => m.recorrenciaPaiId).filter(Boolean) as string[],
            ...movimentos.map((m) => m.recorrenciaId).filter(Boolean) as string[],
        ]));
        const competenciasExcluidas = seriesIdsParaExclusoes.length > 0 && typeof gastoService.listarCompetenciasExcluidasPorSeries === "function"
            ? await gastoService.listarCompetenciasExcluidasPorSeries(seriesIdsParaExclusoes)
            : {};

        acrescentarOcorrenciasVirtuais(
            movimentos,
            recorrencias,
            ano,
            usuarioId,
            Boolean(contaConjuntaAtiva),
            competenciasExcluidas,
        );
        acrescentarSeriesLegadas(movimentos, ano, competenciasExcluidas);

        return montarProjecaoAnual({
            movimentos,
            ano,
            anoVigente,
            categoriaId: filtros.categoriaId,
            responsavelId,
            visao: filtros.visao ?? "projetada",
            referencia: { ano: anoVigente, mes: agora.getUTCMonth() + 1 },
            contaConjunta: contaConjuntaAtiva
                ? {
                    membros: [
                        { id: contaConjuntaAtiva.usuario1.id, nome: contaConjuntaAtiva.usuario1.nome },
                        { id: contaConjuntaAtiva.usuario2.id, nome: contaConjuntaAtiva.usuario2.nome },
                    ],
                }
                : null,
        });
    }
}

export const relatorioService = new RelatorioService();
