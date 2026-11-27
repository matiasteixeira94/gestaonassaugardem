#!/usr/bin/env node
/**
 * Gera data/processed/nps.json (aba NPS da tela Assistência Técnica) a partir
 * das 3 views de NPS do portal de dados (VMC/Vendas/PowerBI/NPS, chave dI5sHbHXI):
 *   - v_nps_pesquisas.csv : 1 linha por pesquisa (unidade x ponto de contato de 3 ou 18 meses)
 *   - v_nps_feedbacks.csv : elogios/ressalvas categorizados (nps_id = id da pesquisa)
 *   - v_nps_ciclos.csv    : tratativa dos detratores (nps_id = id da pesquisa)
 *
 * Escopo: pesquisas do Nassau Garden (UGB VTCA ou nome do empreendimento com
 * "Nassau"). Em 27/11/2026 ainda não havia nenhuma pesquisa do Nassau nas
 * views; o arquivo é gravado vazio e a tela mostra isso.
 *
 * Privacidade: sem nome, CPF e ids do cliente (o portal já mascara nome/CPF).
 * Do responsável pelo ciclo (equipe interna) fica só o primeiro nome.
 *
 * Uso:
 *   node data/scripts/extrair_nps.mjs
 *   node data/scripts/extrair_nps.mjs pesquisas.csv ciclos.csv feedbacks.csv
 */
import { ESCOPO, CHAVE_DADOS, lerFonte, limpo, primeiroNome, dataIso, gravar } from "./_comum.mjs";

const BASE = "https://dados.vianaemoura.com.br/s3/VMC/Vendas/PowerBI/NPS";
const [argP, argC, argF] = process.argv.slice(2);
console.log("Baixando pesquisas, ciclos e feedbacks de NPS...");
const [rowsP, rowsC, rowsF] = await Promise.all([
  lerFonte(argP, `${BASE}/v_nps_pesquisas.csv/${CHAVE_DADOS}`),
  lerFonte(argC, `${BASE}/v_nps_ciclos.csv/${CHAVE_DADOS}`),
  lerFonte(argF, `${BASE}/v_nps_feedbacks.csv/${CHAVE_DADOS}`),
]);

const num = (v) => { const s = limpo(v); if (!s) return null; const n = Number(s.replace(",", ".")); return Number.isFinite(n) ? n : null; };
const texto = (v) => limpo(v).replace(/\s+/g, " ").trim();
const doEscopo = (r) => ESCOPO.ugbs.includes(limpo(r.ugb).toUpperCase()) || ESCOPO.nomeRegex.test(limpo(r.nomeEmpreendimento));

const pesquisas = new Map();
for (const r of rowsP) {
  const id = limpo(r.id);
  if (!id || !doEscopo(r)) continue;
  pesquisas.set(id, {
    id: Number(id),
    un: [limpo(r.quadra), limpo(r.casa)].filter(Boolean).join(" · "),
    ponto: num(r.pontoContato),
    prev: dataIso(r.dataPrevista),
    data: dataIso(r.dataPesquisa),
    status: limpo(r.statusLigacao),
    nota: num(r.nota),
    motivo: texto(r.motivo),
  });
}

const feedbacks = rowsF.filter((r) => pesquisas.has(limpo(r.nps_id))).map((r) => ({
  id: Number(limpo(r.nps_id)),
  tipo: limpo(r.tipo) === "Elogio" ? "E" : "R",
  local: limpo(r.local).toUpperCase(),
  grupo: texto(r.grupo).toUpperCase(),
  fb: texto(r.feedback).toUpperCase(),
}));

// Uma pesquisa pode ter mais de um ciclo; fica o mais recente (maior id).
const ciclos = new Map();
for (const r of rowsC) {
  const id = limpo(r.nps_id);
  if (!pesquisas.has(id)) continue;
  const ciclo = Number(limpo(r.id)) || 0;
  if (ciclos.has(id) && ciclos.get(id)._c > ciclo) continue;
  ciclos.set(id, {
    _c: ciclo, id: Number(id), status: limpo(r.status), h24: limpo(r.contactadoEm24h),
    andamento: texto(r.descricaoAndamento), fechamento: texto(r.descricaoFechamento),
    data_fech: dataIso(r.dataFechamento), resp: primeiroNome(r.responsavel),
  });
}

const lista = [...pesquisas.values()].sort((a, b) => a.id - b.id);
const destino = gravar("nps.json", {
  atualizado_em: new Date().toISOString(),
  fonte: "v_nps_pesquisas.csv + v_nps_feedbacks.csv + v_nps_ciclos.csv (dados.vianaemoura.com.br, versão mascarada). Sem nome, CPF ou id do cliente.",
  escopo: ESCOPO.nome,
  pesquisas: lista,
  feedbacks,
  ciclos: [...ciclos.values()].map(({ _c, ...c }) => c),
});
const resp = lista.filter((p) => p.nota != null);
const nps = resp.length ? Math.round(((resp.filter((p) => p.nota >= 9).length - resp.filter((p) => p.nota <= 6).length) / resp.length) * 100) : null;
console.log(`${lista.length} pesquisas · ${resp.length} respondidas · NPS ${nps ?? "—"} · ${feedbacks.length} feedbacks · ${ciclos.size} ciclos`);
console.log(`Gravado em ${destino}`);
