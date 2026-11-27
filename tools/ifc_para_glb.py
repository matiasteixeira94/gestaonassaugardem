"""Converte um IFC de implantação em modelo 3D leve (GLB) para o visualizador do painel.

- Agrupa os elementos por camada (mesmas regras de tools/ifc_para_svg.py) e
  pinta cada camada com uma cor do sistema.
- O IFC de implantação não traz as torres: com --referencia, as torres entram
  como volumes, a partir do contorno real (c1/c2) do SVG de referência,
  com térreo + 17 pavimentos e uma faixa marcando cada laje.

Uso:
  python tools/ifc_para_glb.py ARQUIVO.ifc assets/modelos/base-executiva-r05.glb --referencia assets/mapas/terreo.svg

Requer: pip install ifcopenshell shapely trimesh
"""
import argparse
import json
import multiprocessing
import os
import re
import sys

import numpy as np
import trimesh
from shapely.geometry import Polygon

sys.path.insert(0, os.path.dirname(__file__))
import ifcopenshell  # noqa: E402
import ifcopenshell.geom  # noqa: E402
from ifc_para_svg import CAMADAS, U, bbox_vagas_ref, camada_de, poligono  # noqa: E402

COR = {  # RGBA 0-255
    "verdes": (164, 201, 140, 255), "pisos": (214, 206, 192, 255), "lajotas": (226, 218, 200, 255),
    "vagas": (176, 184, 186, 255), "piso-tatil": (242, 201, 76, 255), "degraus": (200, 196, 188, 255),
    "cobertas": (150, 165, 170, 255), "muro": (190, 196, 192, 255), "portoes": (196, 122, 58, 255),
    "guarda-corpos": (150, 162, 166, 255), "bicicletario": (122, 166, 194, 255), "lazer": (233, 168, 107, 255),
    "arvores": (86, 150, 84, 255), "pilares": (110, 120, 118, 255),
    "torres": (246, 243, 234, 255), "lajes": (1, 99, 84, 255),
}
ROTULO = {c[0]: c[1] for c in CAMADAS} | {"torres": "Torres (volume)", "lajes": "Pavimentos"}
PISO_COR = {"PAVER COR": (212, 180, 154, 255), "CON_20cm": (223, 227, 228, 255), "AREIA": (227, 213, 185, 255),
            "VAGA ESPECIAL": (207, 224, 236, 255), "ÁREA VERDE VAGA": (200, 222, 180, 255), "PAVER": (221, 214, 201, 255)}

PE_DIREITO = 2.88   # m por pavimento (estimado)
LIMITE_FACES = 1500  # acima disso o elemento vira contorno extrudado (telas, playground...)
PAVIMENTOS = 18     # térreo + 17


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("ifc")
    ap.add_argument("saida")
    ap.add_argument("--referencia")
    a = ap.parse_args()

    f = ifcopenshell.open(a.ifc)
    s = ifcopenshell.geom.settings()
    s.set("use-world-coords", True)
    alvos = [e for e in f.by_type("IfcProduct") if e.Representation and not e.is_a("IfcOpeningElement") and not e.is_a("IfcSpace")]
    it = ifcopenshell.geom.iterator(s, f, multiprocessing.cpu_count(), include=alvos)
    grupos = {}  # camada -> lista de (verts, faces, cor)
    vagas_xy = []
    if it.initialize():
        while True:
            sh = it.get()
            e = f.by_id(sh.id)
            nome = e.Name or ""
            cam = camada_de(e.is_a(), nome)
            if cam:
                v = np.array(sh.geometry.verts, dtype=np.float64).reshape(-1, 3)
                fc = np.array(sh.geometry.faces, dtype=np.int64).reshape(-1, 3)
                if len(fc) > LIMITE_FACES:
                    # simplifica: contorno em planta extrudado até a altura do elemento
                    pl = poligono(sh.geometry.verts, sh.geometry.faces)
                    if pl is not None and not pl.is_empty:
                        zmin, zmax = v[:, 2].min(), v[:, 2].max()
                        polys = list(pl.geoms) if hasattr(pl, "geoms") else [pl]
                        malhas = [trimesh.creation.extrude_polygon(p_, max(zmax - zmin, 0.05)) for p_ in polys if isinstance(p_, Polygon) and p_.area > 1e-4]
                        if malhas:
                            mm = trimesh.util.concatenate(malhas)
                            mm.apply_translation([0, 0, zmin])
                            v, fc = np.asarray(mm.vertices), np.asarray(mm.faces)
                if len(fc):
                    cor = COR[cam[0]]
                    if cam[0] == "pisos":
                        tipo = nome.split(":")[1] if ":" in nome else ""
                        cor = next((c for k, c in PISO_COR.items() if k in tipo and not (k == "PAVER" and "COR" in tipo)), cor)
                    grupos.setdefault(cam[0], []).append((v, fc, cor))
                    if cam[0] == "vagas":
                        vagas_xy.append(v[:, :2])
            if not it.next():
                break

    # Torres como volume, alinhadas pelo conjunto de vagas (mesma lógica do SVG)
    if a.referencia and vagas_xy:
        ref = open(a.referencia, encoding="utf-8").read()
        bb = bbox_vagas_ref(ref)
        xy = np.vstack(vagas_xy)
        vx0, vy1 = xy[:, 0].min(), xy[:, 1].max()
        tx, ty = bb[0] - vx0 * U, bb[1] + vy1 * U
        z0 = min(v[:, 2].min() for lst in grupos.values() for v, _, _ in lst if lst)
        z0 = max(z0, -0.3)
        for cid in ("c1", "c2"):
            m = re.search(rf'id="{cid}"[^>]*\sd="([^"]+)"|\sd="([^"]+)"[^>]*id="{cid}"', ref)
            if not m:
                continue
            pts = [((float(x) - tx) / U, (ty - float(y)) / U) for x, y in re.findall(r"(-?[\d.]+),(-?[\d.]+)", m.group(1) or m.group(2))]
            pol = Polygon(pts).buffer(0)
            altura = PAVIMENTOS * PE_DIREITO
            corpo = trimesh.creation.extrude_polygon(pol, altura)
            corpo.apply_translation([0, 0, z0])
            grupos.setdefault("torres", []).append((corpo.vertices, corpo.faces, COR["torres"]))
            faixa = pol.buffer(0.12)
            for n in range(1, PAVIMENTOS + 1):
                laje = trimesh.creation.extrude_polygon(faixa, 0.22)
                laje.apply_translation([0, 0, z0 + n * PE_DIREITO - 0.22])
                grupos.setdefault("lajes", []).append((laje.vertices, laje.faces, COR["lajes"]))
            topo = trimesh.creation.extrude_polygon(pol.buffer(-0.6), 1.4)
            topo.apply_translation([0, 0, z0 + altura])
            grupos.setdefault("torres", []).append((topo.vertices, topo.faces, (200, 206, 204, 255)))

    # Centraliza no conjunto e converte Z-up (IFC) -> Y-up (glTF)
    todos = np.vstack([v for lst in grupos.values() for v, _, _ in lst])
    cx, cy = (todos[:, 0].min() + todos[:, 0].max()) / 2, (todos[:, 1].min() + todos[:, 1].max()) / 2
    cz = todos[:, 2].min()
    cena = trimesh.Scene()
    camadas = []
    for cam, lst in grupos.items():
        partes = []
        for v, fc, cor in lst:
            vv = np.column_stack([v[:, 0] - cx, v[:, 2] - cz, -(v[:, 1] - cy)])
            mesh = trimesh.Trimesh(vertices=vv, faces=fc, process=False)
            mesh.visual = trimesh.visual.ColorVisuals(mesh, face_colors=np.tile(cor, (len(fc), 1)))
            partes.append(mesh)
        junto = trimesh.util.concatenate(partes)
        junto.merge_vertices()
        cena.add_geometry(junto, node_name=cam, geom_name=cam)
        camadas.append({"id": cam, "nome": ROTULO.get(cam, cam), "elementos": len(lst)})
    os.makedirs(os.path.dirname(a.saida) or ".", exist_ok=True)
    cena.export(a.saida)
    meta = {"camadas": camadas, "torres_volume": "torres" in grupos, "pe_direito_m": PE_DIREITO, "pavimentos": PAVIMENTOS}
    json.dump(meta, open(a.saida.replace(".glb", ".json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(f"Gravado {a.saida} ({os.path.getsize(a.saida) / 1e6:.1f} MB) · " + ", ".join(f"{c['id']}: {c['elementos']}" for c in camadas))


if __name__ == "__main__":
    multiprocessing.freeze_support()
    sys.exit(main())
