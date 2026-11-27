#!/usr/bin/env node
/**
 * Atualiza todos os dados da tela Assistência Técnica:
 *   1. chamados + histórico (portal de dados)
 *   2. NPS (portal de dados)
 *   3. chamados aguardando agendamento (extranet; só se houver sessão salva)
 *
 * Uso: npm run atualizar
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const aqui = (p) => fileURLToPath(new URL(p, import.meta.url));
const rodar = (script) => spawnSync(process.execPath, [aqui(script)], { stdio: "inherit" }).status === 0;

let ok = true;
ok = rodar("./extrair_assistencia_tecnica.mjs") && ok;
ok = rodar("./extrair_nps.mjs") && ok;
if (existsSync(aqui("./viana_extranet/sessao.json"))) {
  ok = rodar("./extrair_chamados_agendamento.mjs") && ok;
} else {
  console.log("\nExtranet: sem sessão salva, agendamento não atualizado. Rode `npm run login-extranet` uma vez.");
}
process.exit(ok ? 0 : 1);
