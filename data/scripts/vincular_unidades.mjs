#!/usr/bin/env node
/**
 * Liga o id interno da unidade (Casa_ID do CSV de chamados) ao apartamento real,
 * cruzando o número do chamado com a listagem da extranet (chamados_agendamento.json),
 * que traz "Bloco A2 / Pavimento 13 / Apartamento 1304".
 *
 * Grava data/raw/unidades_nassau.json, mantendo vínculos já existentes
 * (preenchidos à mão ou em execuções anteriores).
 *
 * Bloco A1/A2 = Torre A; B1/B2 = Torre B. O nº do apto se repete entre blocos (A1 finais 01–06, A2 01–05).
 *
 * Uso: node data/scripts/vincular_unidades.mjs   (depois de extrair chamados e agendamento)
 */
import { readFileSync, writeFileSync } from "node:fs";

const ler = (rel) => JSON.parse(readFileSync(new URL(rel, import.meta.url), "utf8"));
const at = ler("../processed/assistencia_tecnica.json");
const ag = ler("../processed/chamados_agendamento.json");
const destino = new URL("../raw/unidades_nassau.json", import.meta.url);
const vinc = ler("../raw/unidades_nassau.json");
vinc.unidades ||= {};

const num = (v) => String(v ?? "").replace(/\D/g, "").replace(/^0+/, "");
function unidadeDe(texto) {
  const m = String(texto).match(/Bloco\s+([AB])(\d*)\s*\/\s*Pavimento\s+(T[ée]rreo|\d+)\s*\/\s*Apartamento\s+(\d+)/i);
  if (!m) return null;
  const terreo = /^t/i.test(m[3]);
  return { torre: m[1].toUpperCase(), bloco: `${m[1].toUpperCase()}${m[2]}`, apto: terreo ? `T${m[4].slice(-2)}` : m[4] };
}

const porChamado = new Map();
for (const i of ag.itens) {
  const u = unidadeDe(i.unidade);
  if (u) porChamado.set(num(i.numero), u);
}

const achados = new Map(); // uid -> Map de "bloco|apto"
for (const i of at.itens) {
  if (!i.uid) continue;
  const u = porChamado.get(num(i.id));
  if (!u) continue;
  if (!achados.has(i.uid)) achados.set(i.uid, new Map());
  achados.get(i.uid).set(`${u.bloco}|${u.apto}`, u);
}

let novos = 0, conflitos = 0;
for (const [uid, opcoes] of achados) {
  if (opcoes.size > 1) { conflitos++; console.log(`  conflito na unidade ${uid}: ${[...opcoes.keys()].join(", ")}`); continue; }
  const u = [...opcoes.values()][0];
  const atual = vinc.unidades[uid];
  if (atual && (atual.bloco !== u.bloco || String(atual.apto) !== u.apto)) {
    console.log(`  unidade ${uid}: já vinculada a ${atual.torre}/${atual.apto}, extranet diz ${u.torre}/${u.apto} (mantido o existente)`);
    continue;
  }
  if (!atual) novos++;
  vinc.unidades[uid] = { torre: u.torre, bloco: u.bloco, apto: u.apto };
}
vinc.atualizado_em = new Date().toISOString();
vinc.fonte = "Cruzamento do nº do chamado (CSV do portal) com a unidade da extranet (Gestão de Agendamento, UGB VTCA).";
writeFileSync(destino, JSON.stringify(vinc, null, 2) + "\n");

const uids = new Set(at.itens.filter((i) => i.uid).map((i) => i.uid));
const semVinc = [...uids].filter((u) => !vinc.unidades[u]);
console.log(`${novos} vínculos novos · ${Object.keys(vinc.unidades).length} no total · ${conflitos} conflitos · ${semVinc.length} unidades com chamado ainda sem vínculo`);
