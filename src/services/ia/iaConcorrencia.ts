export const MENSAGEM_CONSULTA_EM_ANDAMENTO =
  "Ja existe uma consulta sua em andamento. Por favor, aguarde a resposta atual terminar antes de enviar outra.";

export class ControleConcorrenciaIa {
  private readonly usuariosEmAndamento = new Set<string>();

  tentarIniciar(usuarioId: string): boolean {
    if (this.usuariosEmAndamento.has(usuarioId)) {
      return false;
    }
    this.usuariosEmAndamento.add(usuarioId);
    return true;
  }

  finalizar(usuarioId: string): void {
    this.usuariosEmAndamento.delete(usuarioId);
  }

  estaEmAndamento(usuarioId: string): boolean {
    return this.usuariosEmAndamento.has(usuarioId);
  }

  limpar(): void {
    this.usuariosEmAndamento.clear();
  }
}

export const controleConcorrenciaIa = new ControleConcorrenciaIa();
