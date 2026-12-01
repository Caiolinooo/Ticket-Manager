/** Mensagem segura de qualquer valor capturado em um `catch`. */
export const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e));
