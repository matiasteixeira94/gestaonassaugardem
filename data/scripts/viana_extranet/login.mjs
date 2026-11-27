// login.mjs
// Usa o Google Chrome instalado (channel "chrome"), sem precisar baixar o Chromium do Playwright.
//
// Rode este script UMA VEZ (e sempre que a sessão expirar) pra logar
// manualmente na extranet e salvar os cookies de sessão em sessao.json.
// O script não pede nem vê sua senha em nenhum momento: você mesmo digita
// ela na janela do navegador que abre.
//
// Uso: node data/scripts/viana_extranet/login.mjs

import { chromium } from "playwright";
import { BASE_URL, SESSION_FILE, URL_GESTAO_AGENDAMENTO } from "./cliente.mjs";

console.log("Abrindo o navegador...");
const browser = await chromium.launch({ headless: false, channel: "chrome" });
const context = await browser.newContext();
const page = await context.newPage();
await page.goto(BASE_URL);

console.log("\n>> Faça login normalmente na janela que abriu.");
console.log(">> A sessão é salva sozinha assim que o login for detectado");
console.log(">> (ou pressione ENTER aqui no terminal).\n");

// Detecta o login sozinho (2026-10-26): rodando com "!" no Claude Code o
// ENTER não chega ao script. A cada 3 s pede a página de Gestão de
// Agendamento com os cookies desta janela; logado = não redirecionou, não
// veio o aviso "É necessário fazer login" e a página tem tabela.
async function estaLogado() {
  try {
    const r = await context.request.get(URL_GESTAO_AGENDAMENTO, { timeout: 15000 });
    const html = await r.text();
    return r.url().includes("GestaoAgendamento") && !/necess[aá]rio fazer login/i.test(html) && /<table/i.test(html);
  } catch { return false; }
}
await new Promise((resolve) => {
  process.stdin.once("data", () => resolve());
  const timer = setInterval(async () => {
    if (await estaLogado()) { clearInterval(timer); console.log("Login detectado."); resolve(); }
  }, 3000);
});

await context.storageState({ path: SESSION_FILE });
console.log(`\nSessão salva em: ${SESSION_FILE}`);
console.log(
  "IMPORTANTE: esse arquivo equivale a estar logado na sua conta.\n" +
    "Já está no .gitignore do projeto — não sobe pro Git."
);

await browser.close();
process.exit(0);
