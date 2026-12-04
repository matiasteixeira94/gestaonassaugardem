#!/usr/bin/env node
/**
 * Gera data/processed/chamados_agendamento.json (cartão "Chamados aguardando
 * agendamento" da tela Assistência Técnica) a partir da extranet oficial:
 *   https://extranet.vianaemoura.com.br/Ass/Chamado/GestaoAgendamento?tipoAbertura=1
 *
 * A extranet exige login. Mesmo esquema do projeto matiasdev: rode uma vez
 * (e sempre que a sessão expirar) `npm run login-extranet`, faça login na
 * janela que abrir, e a sessão fica em data/scripts/viana_extranet/sessao.json
 * (no .gitignore: equivale a estar logado na conta).
 *
 * Escopo: só chamados do Nassau Garden (UGB VTCA ou vila com "Nassau").
 * Nunca grava telefone nem nome do solicitante. Grava a unidade (bloco/pavimento/apto).
 *
 * Uso:
 *   npm run agendamento   (abre o Chrome para logar e já extrai na mesma janela)
 *   node data/scripts/extrair_chamados_agendamento.mjs          (usa a sessão salva, se ainda valer)
 */
import { listarChamadosAgendamento, localizacaoDoChamado, BASE_URL } from "./viana_extranet/cliente.mjs";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ESCOPO, dataIso, gravar } from "./_comum.mjs";

const primeiraLinha = (v) => String(v ?? "").split("\n")[0].trim();

console.log("Buscando chamados em Gestão de Agendamento (tipoAbertura=1)...");
const comLogin = process.argv.includes("--login");
// UGB 14 = VTCA (Nassau Garden). Sem o filtro a extranet mostra só a UGB padrão da conta (CA).
const URL_VTCA = `${BASE_URL}/Ass/Chamado/GestaoAgendamento?ugb_id=14&tipoAbertura=1&tipo=&numero=&qtdPaginas=todos`;

const doEscopo = (l) => ESCOPO.ugbs.includes(String(l.ugb ?? "").trim().toUpperCase()) || ESCOPO.nomeRegex.test(`${l.vila} ${l.local}`);

// Chamados que a listagem traz sem Casa/Quadra: abre a página de cada um (mesma
// sessão) e monta "Bloco X / Pavimento Y / Apartamento Z" com o que encontrar.
async function completarUnidades(page, lista) {
  const faltando = lista.filter((l) => doEscopo(l) && !String(l.casaQuadra ?? "").trim());
  if (!faltando.length) return {};
  console.log(`Lendo a unidade de ${faltando.length} chamados sem Casa/Quadra na listagem...`);
  const achadas = {};
  let primeiro = true;
  for (const l of faltando) {
    const n = primeiraLinha(l.numero);
    try {
      const c = await localizacaoDoChamado(page, n);
      if (primeiro) { console.log(`  campos lidos no chamado ${n}:`, c); primeiro = false; }
      const txt = c["apartamento/bloco/pavimento"] || c["casa/quadra"] || "";
      if (/Bloco\s+[AB]\d/i.test(txt)) achadas[n] = txt;
    } catch (e) {
      console.log(`  chamado ${n}: não foi possível ler (${String(e.message).split(String.fromCharCode(10))[0]})`);
    }
  }
  console.log(`  unidade encontrada em ${Object.keys(achadas).length} de ${faltando.length}`);
  return achadas;
}

const bruto = await listarChamadosAgendamento({ headless: true, comLogin, url: URL_VTCA, depois: completarUnidades });
for (const l of bruto) { const u = bruto.extra?.[primeiraLinha(l.numero)]; if (u) l.casaQuadra = u; }
console.log(`Encontrados ${bruto.length} chamados na extranet (todas as obras).`);
const ugbs = {};
for (const l of bruto) ugbs[String(l.ugb).trim() || "?"] = (ugbs[String(l.ugb).trim() || "?"] || 0) + 1;
console.log("Por UGB:", ugbs);
console.log("Exemplos de Casa/Quadra:", [...new Set(bruto.map((l) => primeiraLinha(l.casaQuadra)))].slice(0, 5).join(" | "));
for (const f of bruto.filtros || []) console.log(`Filtro "${f.nome}": ${f.opcoes.slice(0, 30).join(" | ")}${f.opcoes.length > 30 ? " ..." : ""}`);

const hoje = new Date().toISOString().slice(0, 10);
// Quando a extranet não devolve a unidade de um chamado, usa a da extração anterior.
let anteriores = {};
try {
  const velho = JSON.parse(readFileSync(new URL("../processed/chamados_agendamento.json", import.meta.url), "utf8"));
  for (const i of velho.itens || []) if (/Bloco/i.test(i.unidade || "")) anteriores[i.numero] = i.unidade;
} catch {}
let reaproveitadas = 0;
const unidadeDe = (l) => {
  const u = String(l.casaQuadra ?? "").trim();
  if (u) return u;
  const v = anteriores[primeiraLinha(l.numero)];
  if (v) reaproveitadas++;
  return v || "";
};
const itens = bruto.filter(doEscopo).map((l) => ({
  numero: primeiraLinha(l.numero),
  unidade: unidadeDe(l),
  abertura: dataIso(l.abertura),
  prazo: dataIso(l.prazo),
  status: String(l.statusAtual ?? "").trim(),
  tipo: String(l.tipo ?? "").trim(),
}));

const destino = gravar("chamados_agendamento.json", {
  atualizado_em: new Date().toISOString(),
  fonte: "extranet.vianaemoura.com.br/Ass/Chamado/GestaoAgendamento?tipoAbertura=1 (UGB VTCA, sessão logada via Playwright). Sem telefone nem nome do solicitante.",
  escopo: ESCOPO.nome,
  total: itens.length,
  atrasados: itens.filter((i) => i.prazo && i.prazo < hoje).length,
  itens,
});
console.log(`${itens.length} chamados do ${ESCOPO.nome} aguardando agendamento`);
if (reaproveitadas) console.log(`${reaproveitadas} unidades reaproveitadas da extração anterior (extranet não respondeu)`);
console.log(`Gravado em ${destino}`);

// Liga o id interno das unidades (CSV do portal) ao bloco/apto lido acima.
spawnSync(process.execPath, [fileURLToPath(new URL("./vincular_unidades.mjs", import.meta.url))], { stdio: "inherit" });
