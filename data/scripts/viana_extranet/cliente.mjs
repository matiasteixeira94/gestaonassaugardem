// cliente.mjs
//
// Cliente pra acessar, a partir de Node.js, a página "Gestão de Agendamento"
// (Ass/Chamado/GestaoAgendamento) da extranet Viana & Moura — chamados de
// assistência técnica, filtrados por tipoAbertura=1 (pedido do usuário em
// 2026-09-14, substitui a fonte antiga Ass/Chamado/PendenciaAvaliacao que
// estava puxando dado errado pro cartão "Pendências de Avaliação").
//
// A extranet não tem API pública: é login por sessão (cookie). O acesso
// aqui reaproveita uma sessão já logada — rode login.mjs uma vez (ou quando
// expirar) pra logar manualmente e salvar os cookies em sessao.json. Este
// módulo nunca lê, pede ou guarda senha — só os cookies da sessão.
//
// sessao.json equivale a estar logado na conta — está no .gitignore.

import { chromium } from "playwright";
import { existsSync } from "fs";
import { fileURLToPath } from "url";
import path from "path";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const BASE_URL = "https://extranet.vianaemoura.com.br";
export const SESSION_FILE = path.join(__dirname, "sessao.json");
// tipoAbertura=1: filtro indicado pelo usuário (ver comentário acima) — não
// sabemos ainda o que ele significa na extranet, só que é o critério certo
// pro cartão. sync=1 veio junto na URL original, mantido por precaução.
export const URL_GESTAO_AGENDAMENTO = `${BASE_URL}/Ass/Chamado/GestaoAgendamento?tipoAbertura=1&sync=1`;

export function temSessaoSalva() {
  return existsSync(SESSION_FILE);
}

/**
 * Abre um navegador usando a sessão salva e devolve { browser, context, page }.
 * Lembre de chamar `await browser.close()` quando terminar.
 */
export async function abrirSessao({ headless = true } = {}) {
  if (!temSessaoSalva()) {
    throw new Error(
      `Nenhuma sessão salva encontrada em ${SESSION_FILE}.\n` +
        "Rode primeiro: node data/scripts/viana_extranet/login.mjs"
    );
  }
  const browser = await chromium.launch({ headless, channel: "chrome" });
  const context = await browser.newContext({ storageState: SESSION_FILE });
  const page = await context.newPage();
  return { browser, context, page };
}

/**
 * Extrai as linhas da tabela da página atual. Colunas assumidas (a
 * confirmar na primeira extração real — ver comentário no script de
 * extração): Número, Abertura, Prazo, Local, UGB, Vila, Casa/Quadra,
 * Solicitante, Telefones, Status Atual, Tipo, Ações.
 */
async function extrairChamadosDaPagina(page) {
  return page.$$eval("table tbody tr", (trs) =>
    trs
      .filter((tr) => tr.querySelectorAll("td").length >= 11) // pula linha de cabeçalho (th)
      .map((tr) => {
        const tds = tr.querySelectorAll("td");
        const texto = (i) => (tds[i] ? tds[i].innerText.trim() : "");
        return {
          numero: texto(0),
          abertura: texto(1),
          prazo: texto(2),
          local: texto(3),
          ugb: texto(4),
          vila: texto(5),
          casaQuadra: texto(6),
          solicitante: texto(7),
          // Lido aqui só porque a coluna existe na tabela — NUNCA é
          // gravado no processed (ver privacidade_repo_publico).
          telefones: texto(8)
            .split("\n")
            .map((t) => t.trim())
            .filter((t) => t && t !== "-"),
          statusAtual: texto(9),
          tipo: texto(10),
        };
      })
  );
}

/**
 * Vai para a próxima página da listagem. Em vez de clicar na seta "›" (a
 * tela mostra um modal "#carregando" que intercepta o clique bem na hora
 * da transição, derrubando o Playwright em timeout), lemos o href do link
 * e navegamos direto — mesmo destino, sem a corrida com o overlay.
 * Devolve `true` se avançou, `false` se já estava na última página.
 */
async function irParaProximaPagina(page) {
  const botaoProximo = page.locator(".pagination a:has(i.fa-chevron-right)").first();
  if ((await botaoProximo.count()) === 0) return false;

  const li = botaoProximo.locator("xpath=..");
  const desabilitado = await li.evaluate((el) => el.classList.contains("disabled")).catch(() => false);
  if (desabilitado) return false;

  const href = await botaoProximo.getAttribute("href");
  if (!href) return false;

  const destino = new URL(href, BASE_URL).toString();
  await page.goto(destino, { waitUntil: "networkidle" });
  return true;
}

const naTelaDeLogin = async (page) =>
  !page.url().includes("GestaoAgendamento") ||
  (await page.locator('form[action*="Login"] input[name="login"]').count()) > 0 ||
  /necess[aá]rio fazer login/i.test(await page.innerText("body"));

// Abre o Chrome visível, espera a pessoa fazer login e devolve a página já
// logada. A sessão da extranet não sobrevive ao fechamento da janela de login
// (o cookie salvo cai na tela de login na execução seguinte), então a
// extração roda nesta mesma janela.
async function abrirComLogin() {
  const browser = await chromium.launch({ headless: false, channel: "chrome" });
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(BASE_URL);
  console.log(">> Faça login na janela do Chrome que abriu. A extração começa sozinha.");
  const limite = Date.now() + 15 * 60 * 1000;
  for (;;) {
    if (Date.now() > limite) throw new Error("Login não detectado em 15 minutos.");
    await page.waitForTimeout(3000);
    try {
      const r = await context.request.get(URL_GESTAO_AGENDAMENTO, { timeout: 15000 });
      const html = await r.text();
      if (r.url().includes("GestaoAgendamento") && !/necess[aá]rio fazer login/i.test(html) && !/<input[^>]*name=["']login["']/i.test(html) && /<table/i.test(html)) break;
    } catch {}
  }
  console.log("Login detectado.");
  return { browser, context, page };
}

// Campos de filtro da tela (para descobrir, por exemplo, se há seletor de UGB).
async function filtrosDaPagina(page) {
  return page.$$eval("select", (els) => els.map((e) => ({
    nome: e.name || e.id,
    opcoes: [...e.options].map((o) => `${o.value}=${o.textContent.trim()}${o.selected ? "*" : ""}`),
  })));
}

/**
 * Busca os chamados de Gestão de Agendamento (tipoAbertura=1), percorrendo
 * as páginas. comLogin=true abre o Chrome para a pessoa logar e extrai na
 * mesma janela; senão usa a sessão salva (sessao.json).
 */
export async function listarChamadosAgendamento({ headless = true, maxPaginas = 60, comLogin = false, url = URL_GESTAO_AGENDAMENTO, depois = null } = {}) {
  const { browser, context, page } = comLogin ? await abrirComLogin() : await abrirSessao({ headless });
  const chamados = [];
  let filtros = [];
  try {
    // Logo após o login a extranet ainda pode estar redirecionando a janela e
    // atropelar esta navegação; por isso tenta algumas vezes antes de desistir.
    let logado = false;
    for (let t = 1, max = comLogin ? 5 : 1; t <= max && !logado; t += 1) {
      if (comLogin) await page.waitForTimeout(3000);
      try {
        await page.goto(url, { waitUntil: "networkidle" });
        logado = !(await naTelaDeLogin(page));
      } catch (e) {
        if (t === max) throw e;
      }
      if (!logado && comLogin) console.log(`  tentativa ${t}: lista não abriu (${new URL(page.url()).pathname})`);
    }
    if (!logado) {
      throw new Error("A sessão da extranet expirou. Rode: npm run agendamento (abre o Chrome para logar e já extrai).");
    }
    filtros = await filtrosDaPagina(page);
    for (let pagina = 1; pagina <= maxPaginas; pagina += 1) {
      chamados.push(...(await extrairChamadosDaPagina(page)));
      const avancou = await irParaProximaPagina(page);
      if (!avancou) break;
    }
    // Tarefas extras na mesma sessão logada (ex.: ler a unidade de cada chamado)
    if (depois) chamados.extra = await depois(page, chamados);
    await context.storageState({ path: SESSION_FILE });
  } finally {
    await browser.close();
  }
  chamados.filtros = filtros;
  return chamados;
}

// Lê, na página de um chamado, só os campos de localização. A página mostra
// cada dado como <label> seguido de um <input disabled> com o valor; para
// apartamento o rótulo é "Apartamento / Bloco / Pavimento", para casa "Casa/Quadra".
export async function localizacaoDoChamado(page, numero) {
  await page.goto(`${BASE_URL}/Ass/Chamado/Visualizar/${numero}`, { waitUntil: "domcontentloaded" });
  return page.$$eval("label", (labels) => {
    const CHAVE = /^(apartamento\s*\/\s*bloco\s*\/\s*pavimento|casa\s*\/\s*quadra|empreendimento|vila|ugb)$/i;
    const campos = {};
    for (const l of labels) {
      const rot = l.textContent.trim();
      if (!CHAVE.test(rot)) continue;
      let el = l.nextElementSibling;
      while (el && !/^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName)) el = el.nextElementSibling;
      const valor = (el?.value || "").trim();
      const chave = rot.toLowerCase().replace(/\s+/g, "");
      if (valor && !(chave in campos)) campos[chave] = valor;
    }
    return campos;
  });
}
