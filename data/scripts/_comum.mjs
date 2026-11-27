// Utilidades compartilhadas pelos scripts de extração (mesmo padrão do
// projeto matiasdev: baixa CSV do portal de dados, grava JSON em data/processed).
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";

// Escopo do Nassau Garden nas fontes da Viana e Moura.
// Nos CSVs de assistência técnica o empreendimento vertical aparece com
// UGB "VTCA" (Vertical Caruaru). Nas fontes que trazem o nome do
// empreendimento (NPS, extranet), o filtro é pelo nome.
export const ESCOPO = {
  nome: "Nassau Garden",
  ugbs: ["VTCA"],
  nomeRegex: /NASSAU/i,
};

export const CHAVE_DADOS = "dI5sHbHXI"; // ligada a uma conta ativa no portal
export const CHAVE_CASAS = "BzZEMagMg"; // relatório de casas usa outra chave

export async function baixar(url, quem = "gestaonassaugarden", tentativas = 3) {
  // Timeout: sem ele um download emperrado deixa o node parado para sempre.
  // O portal às vezes falha numa chamada isolada; tenta de novo antes de desistir.
  for (let t = 1; ; t++) {
    try {
      const res = await fetch(url, { headers: { "User-Agent": `Mozilla/5.0 (${quem})` }, signal: AbortSignal.timeout(180_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.text();
    } catch (e) {
      if (t >= tentativas) throw new Error(`Falha ao baixar ${url}: ${e.message}`);
      console.log(`  tentativa ${t} falhou (${e.message}), tentando de novo...`);
      await new Promise((r) => setTimeout(r, 3000 * t));
    }
  }
}

// CSV separado por ";" com suporte a aspas. Devolve lista de objetos pelo cabeçalho.
export function lerCsv(texto) {
  const linhas = [];
  let campo = "", linha = [], aspas = false;
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i];
    if (aspas) {
      if (c === '"') { if (texto[i + 1] === '"') { campo += '"'; i++; } else aspas = false; }
      else campo += c;
    } else if (c === '"') aspas = true;
    else if (c === ";") { linha.push(campo); campo = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && texto[i + 1] === "\n") i++;
      linha.push(campo); campo = "";
      if (linha.length > 1 || linha[0] !== "") linhas.push(linha);
      linha = [];
    } else campo += c;
  }
  if (campo !== "" || linha.length) { linha.push(campo); linhas.push(linha); }
  const cab = (linhas.shift() || []).map((h) => h.replace(/^﻿/, "").trim());
  return linhas.map((l) => Object.fromEntries(cab.map((h, i) => [h, l[i] ?? ""])));
}

export async function lerFonte(caminhoLocal, url) {
  return lerCsv(caminhoLocal ? readFileSync(caminhoLocal, "utf8") : await baixar(url));
}

// Desde 25/11 o portal mascara alguns campos com "•••".
const MASC = /^[•\s]+$/;
export const limpo = (v) => { const s = String(v ?? "").trim(); return MASC.test(s) ? "" : s; };
// "Rosely •••" -> "Rosely"
export const primeiroNome = (v) => limpo(String(v ?? "").replace(/•+/g, "")).split(/\s+/)[0] || "";

export function dataIso(v) {
  const s = limpo(v);
  if (!s || s.startsWith("0000")) return null;
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  return m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : null;
}

export function gravar(nome, dados) {
  mkdirSync(new URL("../processed/", import.meta.url), { recursive: true });
  const destino = new URL(`../processed/${nome}`, import.meta.url);
  writeFileSync(destino, JSON.stringify(dados), "utf8");
  return decodeURIComponent(destino.pathname);
}
