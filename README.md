# Gestão de Obras · Nassau Garden

Sistema web de gestão de obras do Nassau Garden (Viana e Moura Construções).

| Módulo | Situação |
|---|---|
| Assistência Técnica | ativo |
| Produção | em breve |
| Infraestrutura | em breve |

## Como abrir
Abra `index.html` no navegador (Chrome ou Edge). Não precisa de servidor.
Os dados ficam salvos no próprio navegador. Use **Exportar backup** para guardar ou levar para outro computador e **Importar backup** para restaurar.

## Mapas
Os SVGs ficam em `assets/mapas/`. Depois de adicionar ou trocar um SVG, rode:

```
node tools/gerar-mapas.mjs
```

O seletor de planta no topo do mapa passa a mostrar o novo arquivo. No térreo, as zonas clicáveis vêm dos ids do SVG:
`c1` (Torre A), `c2` (Torre B), `vagas-*` (estacionamento), `bicicletario*`, `pisos-*`/`piso-tatil*`/`degraus*` (passeios), `muros*` e `guarda*`.
Para mudar essas zonas, edite `ZONAS` em `js/app.js`.

## Assistência Técnica
- Chamados com abertura, local (torre/pavimento/apto ou área comum), cliente, patologia, equipe, prioridade, prazo, conclusão, status e observação.
- O prazo é calculado pela prioridade (Urgente 2 dias, Alta 7, Normal 15, Baixa 30) e pode ser ajustado.
- Indicadores: abertos, atrasados, abertos x concluídos no mês, % no prazo, prazo médio, top 5 patologias, equipes, reincidência e detratores (NPS 0 a 6) com plano de ação.
- **Exportar planilha** gera um CSV (abre no Excel) com os chamados filtrados.

Numeração das unidades: pavimento + final do apto (ex.: `1203`); no térreo, `T01` a `T11`.

### Mapas a partir do IFC (Revit)
```
pip install ifcopenshell shapely
python tools/ifc_para_svg.py "ARQUIVO.ifc" assets/mapas/NOME.svg --titulo "Implantação (R07)" --referencia assets/mapas/terreo.svg
node tools/gerar-mapas.mjs
```
O IFC de implantação não traz as torres: `--referencia` alinha o novo mapa ao `terreo.svg` (pelas vagas) e copia de lá as quadras e as torres (`c1`, `c2`).
A ordem do seletor fica em `ORDEM`, em `tools/gerar-mapas.mjs` (o primeiro abre por padrão).
