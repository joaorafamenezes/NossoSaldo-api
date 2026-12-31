export type ResultadoConsumoLimiteIa = {
  permitido: boolean;
  tentarNovamenteEm: Date | null;
  totalNaJanela: number;
};

export interface IaConsultaLimiteRepositoryPort {
  consumirConsulta(
    usuarioId: string,
    limite: number,
    janelaMs: number,
    agora?: Date,
  ): Promise<ResultadoConsumoLimiteIa>;
}
