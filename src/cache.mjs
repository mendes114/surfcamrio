/**
 * Cache em memória com stale-while-revalidate e fallback para o último
 * resultado bom. Uma fonte que falha temporariamente NÃO zera a lista:
 * continuamos servindo o último valor válido até ele expirar de vez.
 */
export function criarFonteCacheada(nome, carregar, {
  ttlMs = 2 * 60 * 1000,         // depois disso o valor é "velho" e é revalidado em background
  maxIdadeMs = 30 * 60 * 1000,   // depois disso o valor velho é descartado se a fonte continuar falhando
  intervaloMinForcarMs = 20 * 1000,
} = {}) {
  let valor = null;
  let atualizadoEm = 0;
  let emAndamento = null;
  let ultimoErro = null;
  let ultimaFalhaEm = 0;
  let duracaoMs = 0;

  async function executar() {
    if (emAndamento) return emAndamento;
    const inicio = Date.now();
    emAndamento = (async () => {
      try {
        const novo = await carregar();
        valor = novo;
        atualizadoEm = Date.now();
        ultimoErro = null;
        return novo;
      } catch (erro) {
        ultimoErro = erro?.message || String(erro);
        ultimaFalhaEm = Date.now();
        if (valor !== null && Date.now() - atualizadoEm < maxIdadeMs) return valor;
        throw erro;
      } finally {
        duracaoMs = Date.now() - inicio;
        emAndamento = null;
      }
    })();
    return emAndamento;
  }

  async function obter({ forcar = false } = {}) {
    const idade = Date.now() - atualizadoEm;
    if (forcar) {
      if (valor !== null && idade < intervaloMinForcarMs) return valor;
      return executar();
    }
    if (valor === null) return executar();
    if (idade >= ttlMs) executar().catch(() => {});
    return valor;
  }

  function status() {
    return {
      nome,
      ok: valor !== null && !ultimoErro,
      temDados: valor !== null,
      total: Array.isArray(valor) ? valor.length : null,
      atualizadoEm: atualizadoEm ? new Date(atualizadoEm).toISOString() : null,
      erro: ultimoErro,
      ultimaFalhaEm: ultimaFalhaEm ? new Date(ultimaFalhaEm).toISOString() : null,
      duracaoMs,
      carregando: Boolean(emAndamento),
    };
  }

  return { nome, obter, status, aquecer: () => executar().catch(() => {}) };
}
