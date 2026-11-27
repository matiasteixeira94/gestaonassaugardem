// Visualizador 3D do empreendimento (three.js). Carrega só quando a pessoa pede.
// Modelo gerado por tools/ifc_para_glb.py a partir do IFC do Revit.
const MODELOS = {
  "base-executiva-r05": { titulo: "Base executiva (R05)", glb: "assets/modelos/base-executiva-r05.glb" },
};

const $ = (s, el = document) => el.querySelector(s);
const card = $("#card-3d");
let iniciado = false;

$("#btn-3d").addEventListener("click", iniciar);

async function iniciar() {
  if (iniciado) return;
  iniciado = true;
  const tela = $("#v3d");
  tela.innerHTML = `<div class="v3d-msg">Carregando o modelo 3D…</div>`;
  const THREE = await import("three");
  const { OrbitControls } = await import("three/addons/controls/OrbitControls.js");
  const { GLTFLoader } = await import("three/addons/loaders/GLTFLoader.js");

  const chave = Object.keys(MODELOS)[0];
  const modelo = MODELOS[chave];
  const meta = await fetch(modelo.glb.replace(".glb", ".json")).then((r) => r.json()).catch(() => ({ camadas: [] }));

  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  tela.innerHTML = "";
  tela.appendChild(renderer.domElement);

  const cena = new THREE.Scene();
  cena.background = new THREE.Color("#e9efec");
  cena.fog = new THREE.Fog("#e9efec", 400, 900);
  const camera = new THREE.PerspectiveCamera(40, 1, 0.5, 3000);
  const controles = new OrbitControls(camera, renderer.domElement);
  controles.enableDamping = true;
  controles.maxPolarAngle = Math.PI * 0.49;
  controles.minDistance = 10;
  controles.maxDistance = 700;

  cena.add(new THREE.HemisphereLight("#ffffff", "#8aa597", 1.4));
  const sol = new THREE.DirectionalLight("#fff6e5", 2.2);
  sol.position.set(-120, 180, 90);
  sol.castShadow = true;
  sol.shadow.mapSize.set(2048, 2048);
  Object.assign(sol.shadow.camera, { left: -200, right: 200, top: 200, bottom: -200, near: 10, far: 600 });
  sol.shadow.bias = -0.0005;
  cena.add(sol);

  const chao = new THREE.Mesh(new THREE.CircleGeometry(900, 64), new THREE.MeshStandardMaterial({ color: "#dfe7e1", roughness: 1 }));
  chao.rotation.x = -Math.PI / 2;
  chao.position.y = -0.35;
  chao.receiveShadow = true;
  cena.add(chao);

  const gltf = await new GLTFLoader().loadAsync(modelo.glb);
  const raiz = gltf.scene;
  raiz.traverse((o) => {
    if (!o.isMesh) return;
    const torre = o.name.startsWith("torres");
    // O GLB vem sem normais (faces planas) e com cores em sRGB: separa as faces,
    // calcula normais e converte as cores para o espaço linear do three.js.
    let g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry;
    g.computeVertexNormals();
    const cor = g.getAttribute("color");
    if (cor) {
      const lin = new Float32Array(cor.count * 3), c = new THREE.Color();
      for (let i = 0; i < cor.count; i++) {
        c.setRGB(cor.getX(i), cor.getY(i), cor.getZ(i), THREE.SRGBColorSpace);
        lin.set([c.r, c.g, c.b], i * 3);
      }
      g.setAttribute("color", new THREE.BufferAttribute(lin, 3));
    }
    o.geometry = g;
    o.material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: torre ? 0.6 : 0.9, metalness: 0, flatShading: true });
    o.castShadow = true;
    o.receiveShadow = true;
  });
  cena.add(raiz);

  // Enquadra
  const caixa = new THREE.Box3().setFromObject(raiz);
  const centro = caixa.getCenter(new THREE.Vector3());
  const tam = caixa.getSize(new THREE.Vector3());
  const vistas = {
    perspectiva: () => {
      const d = Math.max(tam.x, tam.z);
      camera.position.set(centro.x - d * 0.55, d * 0.62, centro.z + d * 0.75);
      controles.target.set(centro.x, 0, centro.z);
    },
    topo: () => { camera.position.set(centro.x, Math.max(tam.x, tam.z) * 1.25, centro.z + 0.01); controles.target.copy(centro); },
    torres: () => {
      const t = raiz.getObjectByName("torres");
      const c = t ? new THREE.Box3().setFromObject(t).getCenter(new THREE.Vector3()) : centro;
      camera.position.set(c.x + 70, 45, c.z + 90); controles.target.set(c.x, 22, c.z);
    },
  };
  vistas.perspectiva();

  // Camadas (liga/desliga)
  $("#v3d-camadas").innerHTML = (meta.camadas || []).map((c) =>
    `<label class="v3d-chip"><input type="checkbox" data-camada="${c.id}" checked>${c.nome}</label>`).join("");
  $("#v3d-camadas").addEventListener("change", (e) => {
    const no = raiz.getObjectByName(e.target.dataset.camada);
    if (no) no.visible = e.target.checked;
  });
  card.querySelectorAll("[data-vista]").forEach((b) => (b.onclick = () => vistas[b.dataset.vista]()));
  $("#v3d-aviso").hidden = !meta.torres_volume;

  // Tamanho e laço de desenho (pausa fora da tela)
  const ajustar = () => {
    const w = tela.clientWidth, h = tela.clientHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  new ResizeObserver(ajustar).observe(tela);
  ajustar();
  let visivel = true;
  new IntersectionObserver(([e]) => (visivel = e.isIntersecting)).observe(tela);
  renderer.setAnimationLoop(() => {
    if (!visivel) return;
    controles.update();
    renderer.render(cena, camera);
  });
  card.classList.add("carregado");
}
