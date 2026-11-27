"""Converte um IFC de implantação (Revit) em mapa SVG para o sistema.

Projeta a geometria de cada elemento na planta (XY), junta os triângulos num
polígono e grava em camadas no padrão dos mapas do sistema (ids que o app
reconhece: vagas-*, piso-tatil-*, pisos-*, muros-*, guarda-corpos-*,
bicicletario-*, c1/c2 = torres).

O IFC de implantação não traz as torres. Com --referencia, o script alinha o
novo mapa a um SVG existente (casando o conjunto de vagas dos dois) e copia de
lá o contorno das quadras e das torres.

Uso:
  python tools/ifc_para_svg.py ARQUIVO.ifc assets/mapas/implantacao-r06.svg \
      --titulo "Implantação R06" --referencia assets/mapas/terreo.svg

Requer: pip install ifcopenshell shapely
"""
import argparse
import math
import multiprocessing
import re
import sys
import xml.etree.ElementTree as ET

import ifcopenshell
import ifcopenshell.geom
from shapely import affinity
from shapely.geometry import MultiPolygon, Polygon
from shapely.ops import unary_union

U = 20  # unidades SVG por metro (mesmo padrão do terreo.svg)

# (camada, rótulo, regra(entidade, nome) -> bool, estilo, prefixo do id)
CAMADAS = [
    ("verdes", "Áreas verdes", lambda t, n: t == "IfcSlab" and "ÁREA VERDE" in n and "VAGA" not in n,
     "fill:#cfe2c2;stroke:#a9c79a;stroke-width:1", "pisos-verde"),
    ("pisos", "Pisos", lambda t, n: t == "IfcSlab" and n.startswith("Piso:"), None, "pisos"),
    ("lajotas", "Lajotas", lambda t, n: "Lajota" in n, "fill:#e7e1d3;stroke:#c9bfa9;stroke-width:1", "pisos-lajota"),
    ("vagas", "Vagas", lambda t, n: n.startswith("VM-Vagas"), None, "vagas"),
    ("piso-tatil", "Piso tátil", lambda t, n: "Piso Tátil" in n, "fill:#f2c94c;stroke:#d9a91f;stroke-width:.6", "piso-tatil"),
    ("degraus", "Degraus", lambda t, n: n.startswith("UP-DOWN"), "fill:#d9d6cf;stroke:#a8a39a;stroke-width:1", "degraus"),
    ("cobertas", "Cobertas", lambda t, n: t in ("IfcSlab", "IfcRoof", "IfcFlowSegment") and ("Telhado" in n or "Calha" in n),
     "fill:#b9c3c7;fill-opacity:.55;stroke:#7f8b8f;stroke-width:1.5", "cobertas"),
    ("muro", "Muros", lambda t, n: t.startswith("IfcWall"), "fill:#8f9a96;stroke:#5f6b67;stroke-width:1", "muros"),
    ("portoes", "Portões", lambda t, n: t == "IfcDoor", "fill:#c47a3a;stroke:#8a5222;stroke-width:1", "portao"),
    ("guarda-corpos", "Guarda-corpos", lambda t, n: t == "IfcRailing" or "Guarda-corpo" in n,
     "fill:#6c7a80;stroke:#4f5c61;stroke-width:1", "guarda-corpos"),
    ("bicicletario", "Bicicletário", lambda t, n: "Bicycle" in n or "Biciclet" in n, "fill:#7aa6c2;stroke:#4d7d9b;stroke-width:.8", "bicicletario"),
    ("lazer", "Lazer e equipamentos", lambda t, n: t == "IfcFurnishingElement" or any(k in n for k in ("Free_Weight", "Pull-Up", "PLAYGROUND", "PARCÃO", "COMPOSTEIRA")),
     "fill:#e9a86b;stroke:#b8722f;stroke-width:1", "lazer"),
    ("arvores", "Árvores", lambda t, n: "Árvore" in n, "fill:#6fa86a;fill-opacity:.55;stroke:#4c8247;stroke-width:1", "arvores"),
    ("pilares", "Pilares", lambda t, n: t == "IfcColumn", "fill:#5d6764", "pilares"),
]
ESTILO_PISO = {
    "PAVER COR": "fill:#d4b49a;stroke:#b89377;stroke-width:1",
    "PAVER": "fill:#ddd6c9;stroke:#beb4a3;stroke-width:1",
    "CON_20cm": "fill:#dfe3e4;stroke:#b9c2c4;stroke-width:1",
    "AREIA": "fill:#e3d5b9;stroke:#c6b999;stroke-width:1",
    "VAGA ESPECIAL": "fill:#cfe0ec;stroke:#9db9cc;stroke-width:1",
    "ÁREA VERDE VAGA": "fill:#dbe8cf;stroke:#b5cba3;stroke-width:1",
}
ESTILO_VAGA = "fill:none;stroke:#6a7a80;stroke-width:1.7;stroke-linejoin:round"
ESTILO_VAGA_ESPECIAL = "fill:none;stroke:#426e86;stroke-width:2;stroke-linejoin:round"


def camada_de(tipo, nome):
    for c in CAMADAS:
        if c[2](tipo, nome):
            return c
    return None


def poligono(verts, faces):
    tris = []
    for i in range(0, len(faces), 3):
        a, b, c = faces[i], faces[i + 1], faces[i + 2]
        p = [(verts[3 * k], verts[3 * k + 1]) for k in (a, b, c)]
        area = (p[1][0] - p[0][0]) * (p[2][1] - p[0][1]) - (p[2][0] - p[0][0]) * (p[1][1] - p[0][1])
        if abs(area) > 1e-6:
            tris.append(Polygon(p))
    if not tris:
        return None
    g = unary_union(tris).buffer(0.005).buffer(-0.005)
    return g.simplify(0.01) if not g.is_empty else None


def ler_ifc(caminho):
    f = ifcopenshell.open(caminho)
    s = ifcopenshell.geom.settings()
    s.set("use-world-coords", True)
    alvos = [e for e in f.by_type("IfcProduct") if e.Representation and not e.is_a("IfcOpeningElement") and not e.is_a("IfcSpace")]
    it = ifcopenshell.geom.iterator(s, f, multiprocessing.cpu_count(), include=alvos)
    elementos = []
    if it.initialize():
        while True:
            sh = it.get()
            e = f.by_id(sh.id)
            nome = e.Name or ""
            cam = camada_de(e.is_a(), nome)
            if cam:
                g = poligono(sh.geometry.verts, sh.geometry.faces)
                if g is not None:
                    elementos.append((cam, nome, g))
            if not it.next():
                break
    espacos = []
    for sp in f.by_type("IfcSpace"):
        rot = (sp.LongName or sp.Name or "").strip()
        if rot:
            espacos.append(rot)
    return elementos, espacos


def para_svg(g, tx, ty):
    """metros (y para cima) -> unidades SVG (y para baixo) já transladadas."""
    return affinity.affine_transform(g, [U, 0, 0, -U, tx, ty])


def caminho_d(g):
    partes = []
    polys = g.geoms if isinstance(g, MultiPolygon) else [g] if isinstance(g, Polygon) else [p for p in getattr(g, "geoms", []) if isinstance(p, Polygon)]
    for p in polys:
        for anel in [p.exterior, *p.interiors]:
            c = list(anel.coords)[:-1]
            if len(c) >= 3:
                partes.append("M" + " L".join(f"{x:.1f},{y:.1f}" for x, y in c) + "Z")
    return " ".join(partes)


def bbox_vagas_ref(svg_ref):
    xs, ys = [], []
    for d in re.findall(r'id="vagas-\d+"[^>]*\sd="([^"]+)"|\sd="([^"]+)"[^>]*id="vagas-\d+"', svg_ref):
        for x, y in re.findall(r"(-?[\d.]+),(-?[\d.]+)", d[0] or d[1]):
            xs.append(float(x)); ys.append(float(y))
    return (min(xs), min(ys), max(xs), max(ys)) if xs else None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("ifc")
    ap.add_argument("saida")
    ap.add_argument("--titulo", default="Implantação")
    ap.add_argument("--referencia", help="SVG existente para alinhar e copiar quadras/torres")
    a = ap.parse_args()

    print("Lendo geometria do IFC (pode levar alguns minutos)...")
    elementos, espacos = ler_ifc(a.ifc)
    print(f"  {len(elementos)} elementos com geometria")

    vagas = unary_union([g for c, n, g in elementos if c[0] == "vagas"])
    tudo = unary_union([g.envelope for c, n, g in elementos])
    ref_txt = open(a.referencia, encoding="utf-8").read() if a.referencia else None
    bb_ref = bbox_vagas_ref(ref_txt) if ref_txt else None

    if bb_ref and not vagas.is_empty:
        vx0, vy0, vx1, vy1 = vagas.bounds
        # largura/altura em unidades SVG devem bater se a orientação for a mesma
        w, h = (vx1 - vx0) * U, (vy1 - vy0) * U
        wr, hr = bb_ref[2] - bb_ref[0], bb_ref[3] - bb_ref[1]
        print(f"  vagas: IFC {w:.0f}x{h:.0f} · referência {wr:.0f}x{hr:.0f}")
        if abs(w - wr) / wr > 0.03 or abs(h - hr) / hr > 0.03:
            print("  AVISO: o conjunto de vagas não bate com a referência; alinhamento pode estar errado.")
        tx, ty = bb_ref[0] - vx0 * U, bb_ref[1] + vy1 * U
        root = ET.fromstring(ref_txt)
        vb = [float(v) for v in root.get("viewBox").split()]
        x0, y0, x1, y1 = para_svg(tudo, tx, ty).bounds
        x0, y0 = min(x0, vb[0]), min(y0, vb[1])
        x1, y1 = max(x1, vb[0] + vb[2]), max(y1, vb[1] + vb[3])
    else:
        bx0, by0, bx1, by1 = tudo.bounds
        tx, ty = -bx0 * U + 20, by1 * U + 20
        x0, y0, x1, y1 = 0, 0, (bx1 - bx0) * U + 40, (by1 - by0) * U + 40

    ns = 'xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape"'
    out = [f'<?xml version="1.0" encoding="UTF-8"?>',
           f'<svg {ns} version="1.1" viewBox="{x0:.1f} {y0:.1f} {x1 - x0:.1f} {y1 - y0:.1f}" data-unidades-por-metro="{U}">',
           f"<title>Nassau Garden — {a.titulo}</title>",
           f"<desc>Gerado por tools/ifc_para_svg.py a partir de {a.ifc.replace(chr(92), '/').split('/')[-1]}. {U} unidades = 1 m."
           f"{' Quadras e torres copiadas de ' + a.referencia.replace(chr(92), '/').split('/')[-1] + ' (o IFC de implantação não traz as torres).' if ref_txt else ''}"
           f"{' Ambientes no IFC: ' + ', '.join(espacos) + '.' if espacos else ''}</desc>",
           '<defs><filter id="sombra-torres" x="-15%" y="-35%" width="135%" height="180%" color-interpolation-filters="sRGB">'
           '<feDropShadow dx="10" dy="16" stdDeviation="11" flood-color="#344b40" flood-opacity="0.20"/></filter></defs>']

    if ref_txt:
        q = re.search(r'<g[^>]*id="quadras".*?</g>', ref_txt, re.S)
        if q:
            out.append(q.group(0))
    contador = {}
    for cam in CAMADAS:
        itens = [(n, g) for c, n, g in elementos if c is cam]
        if not itens:
            continue
        out.append(f'<g inkscape:groupmode="layer" inkscape:label="{cam[1]}" id="{cam[0]}">')
        for nome, g in itens:
            if cam[0] == "pisos":
                tipo = nome.split(":")[1] if ":" in nome else ""
                estilo = next((v for k, v in ESTILO_PISO.items() if k in tipo and not (k == "PAVER" and "COR" in tipo)), "fill:#e2e2dc;stroke:#c4c4bc;stroke-width:1")
                pref = "pisos-" + re.sub(r"[^a-z0-9]+", "-", tipo.lower().replace("vm-pis-", "").replace("á", "a")).strip("-")
            elif cam[0] == "vagas":
                especial = "Idoso" in nome
                estilo = ESTILO_VAGA_ESPECIAL if especial else ESTILO_VAGA
                pref = "vagas-especial" if especial else "vagas"
            else:
                estilo, pref = cam[3], cam[4]
            contador[pref] = contador.get(pref, 0) + 1
            d = caminho_d(para_svg(g, tx, ty))
            if d:
                rot = nome.split(":")[1] if ":" in nome else nome
                out.append(f'<path style="{estilo}" id="{pref}-{contador[pref]:04d}" d="{d}"><title>{rot}</title></path>')
        out.append("</g>")
    if ref_txt:
        for cam_id in ("lotes", "rotulos-lotes"):
            m = re.search(rf'<g[^>]*id="{cam_id}".*?</g>', ref_txt, re.S)
            if m:
                out.append(m.group(0))
    out.append("</svg>")
    open(a.saida, "w", encoding="utf-8").write("\n".join(out) + "\n")
    print(f"Gravado {a.saida} · " + ", ".join(f"{k}: {v}" for k, v in sorted(contador.items())))


if __name__ == "__main__":
    multiprocessing.freeze_support()
    sys.exit(main())
