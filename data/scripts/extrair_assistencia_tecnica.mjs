#!/usr/bin/env node
/**
 * Gera data/processed/assistencia_tecnica.json (tela Assistência Técnica)
 * a partir dos relatórios publicados em dados.vianaemoura.com.br:
 *   - chamadosAssistenciaTecnica3.csv          1 linha por item/problema de um chamado
 *   - historicoChamadosAssistenciaTecnica.csv  1 linha por mudança de status
 *   - relatorio_de_casas7.csv                  id da unidade -> código (mapa); usa a chave BzZEMagMg
 *
 * Escopo: Nassau Garden (UGB "VTCA" nos chamados, ver ESCOPO em _comum.mjs).
 *
 * Privacidade: não grava telefone, nome do solicitante nem o texto livre da
 * avaliação de campo. Do histórico fica só o primeiro nome de quem atendeu
 * (equipe interna). O portal já entrega esses campos mascarados ("•••").
 *
 * Prazos (PrazoComb* / PrazoMax*) NÃO são usados: na fonte eles são
 * reescritos a cada reagendamento e não guardam o prazo original
 * (mesma conclusão do projeto matiasdev, conferida com a extranet).
 *
 * Uso:
 *   node data/scripts/extrair_assistencia_tecnica.mjs
 *   node data/scripts/extrair_assistencia_tecnica.mjs chamados.csv historico.csv casas.csv
 */
import { ESCOPO, CHAVE_DADOS, CHAVE_CASAS, lerFonte, limpo, primeiroNome, dataIso, gravar } from "./_comum.mjs";

const URL_CHAMADOS = `https://dados.vianaemoura.com.br/s3/VMC/Obra/chamadosAssistenciaTecnica3.csv/${CHAVE_DADOS}`;
const URL_HISTORICO = `https://dados.vianaemoura.com.br/s3/VMC/Obra/historicoChamadosAssistenciaTecnica.csv/${CHAVE_DADOS}`;
const URL_CASAS = `https://dados.vianaemoura.com.br/s3/VMC/PCP/Relatorio%20de%20Casas/relatorio_de_casas7.csv/${CHAVE_CASAS}`;

const [argC, argH, argU] = process.argv.slice(2);
console.log("Baixando chamados, histórico e relatório de casas...");
const [chamados, historico, casas] = await Promise.all([
  lerFonte(argC, URL_CHAMADOS), lerFonte(argH, URL_HISTORICO), lerFonte(argU, URL_CASAS),
]);

const doEscopo = (ugb) => ESCOPO.ugbs.includes(limpo(ugb).toUpperCase());
const idNum = (v) => limpo(v).replace(/\.0+$/, "");

// Unidades do empreendimento no relatório de casas (hoje o Nassau ainda não
// aparece lá; quando aparecer, o código da unidade passa a vir daqui).
const unidadePorId = new Map();
for (const r of casas) {
  if (!doEscopo(r.UGB) && !ESCOPO.nomeRegex.test(r.Empreendimento || "")) continue;
  unidadePorId.set(idNum(r.id), { codigo: limpo(r.Casa), entrega: dataIso(r.entregaReal) });
}

const GRAVIDADE = { "1.0": "1 (mais urgente)", "2.0": "2", "3.0": "3" };
const PROCEDENTE = new Set(["Procedente", "Nao Procedente", "Sem Acordo"]);
const AVALIACAO_CLIENTE = { Sim: "Sim", Nao: "Não", "Cliente nao encontrado": "Cliente não encontrado", "Nao Avaliado": "Não avaliado", Outros: "Outros" };

const AINDA_NAO_AVALIADO = new Set(["Inserido", "1º contato", "Agendado", "Cliente Não Contactado", "Cliente Não Disponível"]);
const ENCERRADO = new Set(["Realizado", "Finalizado Não Procedente", "Cancelado", "Excluído", "Pesquisa Realizada"]);

const itens = [];
for (const r of chamados) {
  const id = limpo(r.ID);
  if (!id || !doEscopo(r.UGB)) continue;
  const problema = limpo(r.Problema) || "Não informado";
  const [categoria, detalhe = ""] = problema.split(/\s*>\s*/);
  const casaId = idNum(r.Casa_ID);
  const u = unidadePorId.get(casaId);
  itens.push({
    id,
    tc: limpo(r["Tipo Chamado"]) || "Outros",
    tipo: limpo(r.Tipo) === "Infra" ? "Área comum" : "Unidade",
    uid: casaId || null,   // id da unidade na fonte (cruza com data/raw/unidades_nassau.json)
    un: u?.codigo || null, // código da unidade, se o relatório de casas trouxer
    cat: categoria,
    pb: problema,
    det: detalhe,
    st: limpo(r.Status) || "Outros",
    pr: PROCEDENTE.has(limpo(r.Procedente)) ? limpo(r.Procedente) : null,
    gv: GRAVIDADE[limpo(r.Gravidade)] || "Não informada",
    ac: AVALIACAO_CLIENTE[limpo(r.AvaliacaoCliente)] || "Não avaliado",
    da: dataIso(r.DataAberturaChamado),
    // Nos chamados do Nassau (nov/2026) a fonte preenche avaliação/término
    // com a própria data de abertura em itens que ainda estão "Inserido" /
    // "1º contato". Essas datas só valem depois que o item sai dessas etapas.
    dav: AINDA_NAO_AVALIADO.has(limpo(r.Status)) ? null : dataIso(r["DataAvaliaçãoChamado"]),
    dte: ENCERRADO.has(limpo(r.Status)) ? dataIso(r.DataTerminoChamado) : null,
  });
}

// Histórico resumido por chamado: 1ª data de cada status + quem realizou.
const ids = new Set(itens.map((i) => i.id));
const eventos = new Map();
for (const r of historico) {
  const id = limpo(r.ID);
  if (!ids.has(id)) continue;
  if (!eventos.has(id)) eventos.set(id, []);
  eventos.get(id).push({ s: limpo(r.Status), d: dataIso(r.Data), u: primeiroNome(r["Usuário"]) });
}
const primeira = (l, s) => l.filter((e) => e.s === s && e.d).map((e) => e.d).sort()[0] ?? null;
const hist = {};
for (const [id, l] of eventos) {
  l.sort((a, b) => (a.d || "").localeCompare(b.d || ""));
  hist[id] = {
    ins: primeira(l, "Inserido"), age: primeira(l, "Agendado"), ava: primeira(l, "Avaliado"), rea: primeira(l, "Realizado"),
    tec: l.find((e) => e.s === "Realizado" && e.u)?.u ?? null,
    pesq: l.some((e) => e.s === "Pesquisa Realizada"),
    ev: l.filter((e) => e.s).map((e) => [e.d, e.s, e.u]),
  };
}

const saida = {
  atualizado_em: new Date().toISOString(),
  fonte: "chamadosAssistenciaTecnica3.csv + historicoChamadosAssistenciaTecnica.csv + relatorio_de_casas7.csv (dados.vianaemoura.com.br). Sem telefone, nome do solicitante ou texto livre da avaliação.",
  escopo: `${ESCOPO.nome} (UGB ${ESCOPO.ugbs.join(", ")})`,
  itens,
  historico: hist,
};
const destino = gravar("assistencia_tecnica.json", saida);
console.log(`${itens.length} itens · ${ids.size} chamados · ${Object.keys(hist).length} com histórico · ${unidadePorId.size} unidades no relatório de casas`);
console.log(`Gravado em ${destino}`);
