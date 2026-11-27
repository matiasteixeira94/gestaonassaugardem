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
 * Nunca grava telefone. Grava só o primeiro nome do solicitante.
 *
 * Uso:
 *   npm run agendamento   (abre o Chrome para logar e já extrai na mesma janela)
 *   node data/scripts/extrair_chamados_agendamento.mjs          (usa a sessão salva, se ainda valer)
 */
import { listarChamadosAgendamento } from "./viana_extranet/cliente.mjs";
import { ESCOPO, dataIso, gravar } from "./_comum.mjs";

const primeiraLinha = (v) => String(v ?? "").split("\n")[0].trim();

console.log("Buscando chamados em Gestão de Agendamento (tipoAbertura=1)...");
const comLogin = process.argv.includes("--login");
const bruto = await listarChamadosAgendamento({ headless: true, comLogin });
console.log(`Encontrados ${bruto.length} chamados na extranet (todas as obras).`);
const ugbs = {};
for (const l of bruto) ugbs[String(l.ugb).trim() || "?"] = (ugbs[String(l.ugb).trim() || "?"] || 0) + 1;
console.log("Por UGB:", ugbs);
for (const f of bruto.filtros || []) console.log(`Filtro "${f.nome}": ${f.opcoes.slice(0, 30).join(" | ")}${f.opcoes.length > 30 ? " ..." : ""}`);

const doEscopo = (l) => ESCOPO.ugbs.includes(String(l.ugb ?? "").trim().toUpperCase()) || ESCOPO.nomeRegex.test(`${l.vila} ${l.local}`);
const hoje = new Date().toISOString().slice(0, 10);
const itens = bruto.filter(doEscopo).map((l) => ({
  numero: primeiraLinha(l.numero),
  unidade: String(l.casaQuadra ?? "").trim(),
  solicitante: primeiraLinha(l.solicitante).split(/\s+/)[0] || "",
  abertura: dataIso(l.abertura),
  prazo: dataIso(l.prazo),
  status: String(l.statusAtual ?? "").trim(),
  tipo: String(l.tipo ?? "").trim(),
}));

const destino = gravar("chamados_agendamento.json", {
  atualizado_em: new Date().toISOString(),
  fonte: "extranet.vianaemoura.com.br/Ass/Chamado/GestaoAgendamento?tipoAbertura=1 (sessão logada via Playwright). Sem telefone.",
  escopo: ESCOPO.nome,
  total: itens.length,
  atrasados: itens.filter((i) => i.prazo && i.prazo < hoje).length,
  itens,
});
console.log(`${itens.length} chamados do ${ESCOPO.nome} aguardando agendamento`);
console.log(`Gravado em ${destino}`);
