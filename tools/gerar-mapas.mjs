// Converte os SVGs de assets/mapas/*.svg em assets/mapas/mapas.js,
// para o sistema abrir os mapas direto do arquivo (file://), sem servidor.
// Uso: node tools/gerar-mapas.mjs
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, basename, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "assets", "mapas");
const mapas = {};
// Ordem no seletor (o primeiro abre por padrão); os demais vêm em ordem alfabética.
const ORDEM = ["implantacao-r06", "base-executiva-r05", "terreo"];
const pos = (f) => { const i = ORDEM.indexOf(basename(f, ".svg")); return i === -1 ? ORDEM.length : i; };
for (const f of readdirSync(dir).filter((f) => f.endsWith(".svg")).sort((a, b) => pos(a) - pos(b) || a.localeCompare(b))) {
  let svg = readFileSync(join(dir, f), "utf8").replace(/<\?xml[^>]*>\s*/, "");
  const titulo = (svg.match(/<title>([^<]*)<\/title>/) || [])[1] || basename(f, ".svg");
  mapas[basename(f, ".svg")] = { titulo: titulo.replace(/^Nassau Garden\s*[—-]\s*/i, ""), svg };
}
writeFileSync(
  join(dir, "mapas.js"),
  "// Gerado por tools/gerar-mapas.mjs — não edite à mão.\nwindow.NG_MAPAS = " + JSON.stringify(mapas) + ";\n"
);
console.log("Mapas gerados:", Object.keys(mapas).join(", "));
