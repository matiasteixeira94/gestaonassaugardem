/* Gestão de Obras · Nassau Garden · Assistência Técnica
   Lê os JSON gerados por data/scripts/*.mjs (npm run atualizar).
   Precisa ser servido por HTTP (npm run servidor ou qualquer servidor estático). */
(async () => {
  "use strict";

  // ---------- utilidades ----------
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmt = (n) => Number(n).toLocaleString("pt-BR");
  const br = (s) => (s ? s.slice(0, 10).split("-").reverse().join("/") : "—");
  const dias = (a, b) => Math.round((new Date(b + "T12:00") - new Date(a + "T12:00")) / 864e5);
  const hoje = new Date().toISOString().slice(0, 10);
  const media = (l) => (l.length ? l.reduce((a, b) => a + b, 0) / l.length : null);
  const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
  const contar = (lista, f) => { const m = new Map(); lista.forEach((x) => { const k = f(x); m.set(k, (m.get(k) || 0) + 1); }); return [...m.entries()].sort((a, b) => b[1] - a[1]); };
  async function carregar(nome) {
    const r = await fetch(nome, { cache: "no-store" });
    if (!r.ok) throw new Error(`${nome}: HTTP ${r.status}`);
    return r.json();
  }

  // ---------- status ----------
  // Pendente = registrado/avaliado sem execução (mesmo critério do matiasdev).
  const PENDENTES = ["Inserido", "Avaliado"];
  const ENCERRADOS = ["Realizado", "Finalizado Não Procedente", "Cancelado", "Excluído", "Pesquisa Realizada"];
  const grupoStatus = (s) => (PENDENTES.includes(s) ? "pendente" : ENCERRADOS.includes(s) ? "encerrado" : "andamento");
  const COR_GRUPO = { pendente: "var(--ng-orange)", andamento: "var(--vm-gold)", encerrado: "var(--ng-teal)" };

  // ---------- dados ----------
  let at, nps = null, ag = null, vinc = { unidades: {} };
  try {
    at = await carregar("data/processed/assistencia_tecnica.json");
  } catch (e) {
    $("#erro").innerHTML = `<div class="card aviso"><b>Não foi possível carregar os dados.</b><br>
      ${location.protocol === "file:" ? "A página foi aberta direto do arquivo. Rode <code>npm run servidor</code> e acesse <code>http://localhost:5500</code>." : "Rode <code>npm run atualizar</code> para gerar <code>data/processed/assistencia_tecnica.json</code>."}
      <br><span class="muted small">${esc(e.message)}</span></div>`;
    $("#sub-atualizado").textContent = "Sem dados";
    return;
  }
  [nps, ag, vinc] = await Promise.all([
    carregar("data/processed/nps.json").catch(() => null),
    carregar("data/processed/chamados_agendamento.json").catch(() => null),
    carregar("data/raw/unidades_nassau.json").catch(() => ({ unidades: {} })),
  ]);
  const itens = at.itens;
  const hist = at.historico || {};

  // ----- unidades: bloco + apartamento -----
  // Cada torre tem 2 blocos por andar: A1/B1 com finais 01–06 e A2/B2 com 01–05
  // (11 aptos por pavimento). O número do apto se repete entre blocos, então a
  // unidade é "bloco + apto". Fontes, em ordem: unidade que a extranet mostra no
  // chamado (Gestão de Agendamento) e o vínculo por id em data/raw/unidades_nassau.json.
  const ANDARES = 17;
  const UN = new Map(); // chave -> { torre, bloco, andar, fim, col, apto, label }
  function montarUnidade(bloco, andar, fim) {
    bloco = String(bloco || "").toUpperCase();
    const torre = bloco[0], lado = bloco[1] === "2" ? 2 : 1;
    if (!["A", "B"].includes(torre) || !(andar >= 0 && andar <= ANDARES) || !(fim >= 1 && fim <= (lado === 1 ? 6 : 5))) return null;
    const apto = andar === 0 ? `T${String(fim).padStart(2, "0")}` : `${andar}${String(fim).padStart(2, "0")}`;
    const u = { torre, bloco: `${torre}${lado}`, andar, fim, col: lado === 1 ? fim : 6 + fim, apto, chave: `${torre}${lado}-${apto}`, label: `Torre ${torre} · Bloco ${torre}${lado} · ${apto}` };
    UN.set(u.chave, u);
    return u;
  }
  function unidadeDoTexto(txt) { // "Bloco A2 / Pavimento 13 / Apartamento 1304" | "... Pavimento Térreo / Apartamento 03"
    const m = String(txt || "").match(/Bloco\s+([AB]\d)\s*\/\s*Pavimento\s+(T[ée]rreo|\d+)\s*\/\s*Apartamento\s+(\d+)/i);
    return m ? montarUnidade(m[1], /^t/i.test(m[2]) ? 0 : Number(m[2]), Number(m[3].slice(-2))) : null;
  }
  function unidadeDoVinculo(v) { // { bloco: "B1", apto: "302" | "T03" }
    if (!v) return null;
    const s = String(v.apto || "").toUpperCase(), m = s.match(/^(T|\d{0,2}?)(\d{2})$/);
    return m ? montarUnidade(v.bloco || `${v.torre}1`, m[1] === "T" || m[1] === "" ? 0 : Number(m[1]), Number(m[2])) : null;
  }
  const soNum = (v) => String(v ?? "").replace(/\D/g, "").replace(/^0+/, "");
  const unPorChamado = new Map((ag?.itens || []).map((c) => [soNum(c.numero), unidadeDoTexto(c.unidade)]).filter(([, u]) => u));
  for (const i of itens) {
    i.uidFonte = i.uid;
    const u = unPorChamado.get(soNum(i.id)) || unidadeDoVinculo(i.uid && vinc.unidades?.[i.uid]);
    if (u) i.uid = u.chave; // a mesma unidade, venha de onde vier, vira uma chave só
  }
  const unidadeDe = (i) => {
    const u = i.uid && UN.get(i.uid);
    if (u) return { label: u.label, torre: u.torre };
    return { label: i.uid ? `Unid. #${i.uid}` : "Não informada", torre: null };
  };

  // ---------- cabeçalho, barra lateral ----------
  const quando = (iso) => (iso ? new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "—");
  $("#sub-atualizado").textContent = `${at.escopo} · atualizado em ${quando(at.atualizado_em)}`;
  $("#rodape-fonte").textContent = `Fonte: ${at.fonte}`;

  const SB = "ng-sidebar-recolhida";
  const aplicarSB = (v) => document.body.classList.toggle("sb-mini", v);
  aplicarSB(localStorage.getItem(SB) === "1");
  $("#sb-toggle").onclick = () => { const v = !document.body.classList.contains("sb-mini"); localStorage.setItem(SB, v ? "1" : "0"); aplicarSB(v); };

  // ---------- filtros ----------
  const F = { de: "", ate: "", tc: "", st: "", gv: "", cat: "", busca: "", dia: "", uid: "" };
  const opcoes = (sel, valores) => $(sel).insertAdjacentHTML("beforeend", valores.map((v) => `<option>${esc(v)}</option>`).join(""));
  opcoes("#f-tc", [...new Set(itens.map((i) => i.tc))].sort());
  opcoes("#f-st", [...new Set(itens.map((i) => i.st))].sort());
  opcoes("#f-gv", [...new Set(itens.map((i) => i.gv))].sort());
  opcoes("#f-cat", [...new Set(itens.map((i) => i.cat))].sort((a, b) => a.localeCompare(b, "pt-BR")));
  const ligar = (id, k) => $(id).addEventListener("input", (e) => { F[k] = e.target.value; pagina = 0; render(); });
  ligar("#f-de", "de"); ligar("#f-ate", "ate"); ligar("#f-tc", "tc"); ligar("#f-st", "st"); ligar("#f-gv", "gv"); ligar("#f-cat", "cat"); ligar("#f-busca", "busca");
  $("#f-limpar").onclick = () => { Object.keys(F).forEach((k) => (F[k] = "")); $$(".filtros input, .filtros select").forEach((e) => (e.value = "")); pagina = 0; render(); };
  const setF = (k, v) => { F[k] = F[k] === v ? "" : v; const el = $(`#f-${k}`); if (el) el.value = F[k]; pagina = 0; render(); };

  function filtrados() {
    const q = F.busca.trim().toLowerCase();
    return itens.filter((i) =>
      (!F.de || (i.da && i.da >= F.de)) && (!F.ate || (i.da && i.da <= F.ate)) &&
      (!F.tc || i.tc === F.tc) && (!F.st || i.st === F.st) && (!F.gv || i.gv === F.gv) && (!F.cat || i.cat === F.cat) &&
      (!F.dia || i.da === F.dia) && (!F.uid || i.uid === F.uid) &&
      (!q || `${i.id} ${unidadeDe(i).label} ${i.pb}`.toLowerCase().includes(q)));
  }

  function renderChips() {
    const nomes = { de: "De", ate: "Até", tc: "Tipo", st: "Status", gv: "Gravidade", cat: "Categoria", busca: "Busca", dia: "Dia", uid: "Unidade" };
    const ativos = Object.entries(F).filter(([, v]) => v);
    $("#chips").innerHTML = ativos.map(([k, v]) => `<button class="chip" data-k="${k}">${nomes[k]}: <b>${esc(k === "dia" || k === "de" || k === "ate" ? br(v) : k === "uid" ? unidadeDe({ uid: v }).label : v)}</b> ✕</button>`).join("");
    $$(".chip").forEach((b) => (b.onclick = () => setF(b.dataset.k, F[b.dataset.k])));
  }

  // ---------- componentes ----------
  const kpi = (label, valor, hint, cls = "") => `<div class="kpi ${cls}"><div class="label">${label}</div><div class="value">${valor}</div><div class="hint">${hint}</div></div>`;
  function barras(lista, { max, cor, onClick, ativo, total } = {}) {
    if (!lista.length) return `<p class="empty">Sem dados com esses filtros.</p>`;
    const m = max ?? Math.max(...lista.map((x) => x[1]));
    return `<div class="barras">${lista.map(([k, v]) => `
      <button class="bar-row ${onClick ? "click" : ""} ${ativo === k ? "on" : ""}" data-k="${esc(k)}" ${onClick ? "" : "disabled"}>
        <span class="bar-lbl" title="${esc(k)}">${esc(k)}</span>
        <span class="bar"><i style="width:${(v / m) * 100}%;background:${typeof cor === "function" ? cor(k) : cor || "var(--ng-teal)"}"></i></span>
        <span class="bar-val">${fmt(v)}${total ? `<small> ${pct(v, total)}%</small>` : ""}</span>
      </button>`).join("")}</div>`;
  }
  const ligarBarras = (sel, fn) => $$(`${sel} .bar-row.click`).forEach((b) => (b.onclick = () => fn(b.dataset.k)));

  // ---------- render: aba chamados ----------
  let pagina = 0;
  const POR_PAGINA = 25;

  function render() {
    renderChips();
    const L = filtrados();
    const chamados = new Map();
    L.forEach((i) => { if (!chamados.has(i.id)) chamados.set(i.id, []); chamados.get(i.id).push(i); });
    const unidades = new Set(L.filter((i) => i.uid).map((i) => i.uid));
    const pend = L.filter((i) => grupoStatus(i.st) === "pendente");
    const unidPend = new Set(pend.filter((i) => i.uid).map((i) => i.uid));
    const tAval = media(L.filter((i) => i.da && i.dav).map((i) => dias(i.da, i.dav)));
    const comProc = L.filter((i) => i.pr);
    const proc = comProc.filter((i) => i.pr === "Procedente").length;

    // badge na barra lateral: itens pendentes (sem filtro)
    const pendTotal = itens.filter((i) => grupoStatus(i.st) === "pendente").length;
    const b = $("#nav-at-badge"); b.hidden = !pendTotal; b.textContent = pendTotal; b.title = `${pendTotal} itens pendentes`;

    // ----- indicadores (unidade principal = chamado; gravidade é do chamado) -----
    const nCh = chamados.size;
    const lista = [...chamados.values()];
    const diasAbertura = new Set(L.map((i) => i.da).filter(Boolean)).size;
    const porGv = contar(lista, (l) => l[0].gv);
    const chPorCat = new Map();
    lista.forEach((l) => new Set(l.map((i) => i.cat)).forEach((c) => chPorCat.set(c, (chPorCat.get(c) || 0) + 1)));
    const top3 = [...chPorCat.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);
    const top3Set = new Set(top3.map((t) => t[0]));
    const chTop3 = lista.filter((l) => l.some((i) => top3Set.has(i.cat))).length; // chamados distintos
    const chPorUnid = contar(lista.filter((l) => l[0].uid), (l) => l[0].uid);
    const reinc = chPorUnid.filter(([, n]) => n > 1);
    const periodo = diasAbertura ? `${br(L.reduce((m, i) => (i.da && i.da < m ? i.da : m), "9999"))} a ${br(L.reduce((m, i) => (i.da && i.da > m ? i.da : m), ""))}` : "—";
    $("#ind-periodo").textContent = `Chamados abertos de ${periodo}. Um chamado pode reunir vários itens (problemas).`;

    // ----- painel de indicadores (cartão principal + concentração + números) -----
    const dec = (n, c = 1) => n.toFixed(c).replace(".", ",");
    const anel = (frac, cls) => {
      const r = 52, c = 2 * Math.PI * r, f = Math.max(0, Math.min(1, frac || 0));
      return `<svg class="anel ${cls}" viewBox="0 0 128 128" aria-hidden="true"><circle class="anel-trilho" cx="64" cy="64" r="${r}"/>
        <circle class="anel-valor" cx="64" cy="64" r="${r}" stroke-dasharray="${(f * c).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 64 64)"/>
        <circle class="anel-ponta" cx="${(64 + r * Math.sin(2 * Math.PI * f)).toFixed(1)}" cy="${(64 - r * Math.cos(2 * Math.PI * f)).toFixed(1)}" r="6"/></svg>`;
    };
    const gvOrd = [...porGv].sort((a, b) => a[0].localeCompare(b[0]));
    const n1 = gvOrd.find(([g]) => g.startsWith("1"))?.[1] || 0;
    const f1 = nCh ? n1 / nCh : 0;
    const chReinc = reinc.reduce((s, [, n]) => s + n, 0);
    const fTop3 = nCh ? chTop3 / nCh : 0;
    const corHero = (g) => (g.startsWith("1") ? "#fff8ec" : "rgba(255,255,255,.35)");
    const tile = (rot, val, sub) => `<div class="tile"><span>${rot}</span><b>${val}</b><small>${sub}</small></div>`;
    $("#ind-painel").innerHTML = `
      <article class="hero">
        <span class="hero-tag"><i></i>Assistência técnica · vertical</span>
        <div class="hero-topo">
          <div class="anel-box">${anel(f1, "claro")}<span class="anel-txt">${Math.round(f1 * 100)}%</span></div>
          <div>
            <h3 class="hero-num">${fmt(nCh)} <span>chamados</span></h3>
            <p class="hero-sub">${fmt(n1)} de gravidade 1 (mais urgente) · ${fmt(L.length)} itens reportados</p>
          </div>
        </div>
        <div class="hero-split">${gvOrd.map(([g, n]) => `<i style="flex:${n};background:${corHero(g)}" title="Gravidade ${esc(g)}: ${n}"></i>`).join("")}</div>
        <div class="hero-leg">${gvOrd.map(([g, n]) => `<span><i style="background:${corHero(g)}"></i>Gravidade ${esc(g.replace(" (mais urgente)", ""))}: ${fmt(n)} (${dec(nCh ? (100 * n) / nCh : 0)}%)</span>`).join("")}</div>
        <div class="hero-tiles">
          ${tile("Itens por chamado", dec(L.length / (nCh || 1), 2), "problemas em cada chamado")}
          ${tile("Chamados por dia", diasAbertura ? dec(nCh / diasAbertura) : "—", `${fmt(diasAbertura)} dias com abertura`)}
          ${tile("Itens pendentes", fmt(pend.length), `Inserido ou Avaliado · ${fmt(unidPend.size)} unid.`)}
        </div>
        <a class="hero-link" href="#tabela">Ver chamado a chamado →</a>
      </article>
      <article class="sec">
        <span class="sec-tag">Concentração dos problemas</span>
        <div class="sec-topo">
          <div class="anel-box">${anel(fTop3, "escuro")}<span class="anel-txt">${Math.round(fTop3 * 100)}%</span></div>
          <div><h3>3 maiores categorias</h3><p>${fmt(chTop3)} de ${fmt(nCh)} chamados</p></div>
        </div>
        <div class="sec-chips">${top3.map(([c, n]) => `<button class="sec-chip" data-cat="${esc(c)}" title="Filtrar por ${esc(c)}">${esc(c)} <b>${fmt(n)}</b></button>`).join("")}</div>
        <div class="sec-tiles">
          ${tile("Unidades reincidentes", fmt(reinc.length), "com 2 ou mais chamados")}
          ${tile("Chamados delas", `${dec(nCh ? (100 * chReinc) / nCh : 0)}%`, `${fmt(chReinc)} de ${fmt(nCh)}`)}
        </div>
      </article>
      <div class="stats">
        <div><span>Unidades com chamado</span><b>${fmt(unidades.size)} <small>de 396</small></b><em>${pct(unidades.size, 396)}% das unidades</em></div>
        <div><span>Itens reportados</span><b>${fmt(L.length)}</b><em>${fmt(L.filter((i) => !i.uid).length)} sem unidade na fonte</em></div>
        <div><span>Aguardando agendamento</span><b>${ag ? fmt(ag.total) : "—"}</b><em>${ag ? `${fmt(ag.atrasados)} com prazo vencido` : "extranet ainda não conectada"}</em></div>
        <div><span>Tempo até a avaliação</span><b>${tAval == null ? "—" : dec(tAval) + " <small>dias</small>"}</b><em>${comProc.length ? `${pct(proc, comProc.length)}% procedentes` : "nenhum item avaliado ainda"}</em></div>
      </div>`;
    $$("#ind-painel .sec-chip").forEach((c) => (c.onclick = () => setF("cat", c.dataset.cat)));

    // evolução diária
    const porDia = new Map(); L.forEach((i) => i.da && porDia.set(i.da, (porDia.get(i.da) || 0) + 1));
    const diasOrd = [...porDia.keys()].sort();
    if (diasOrd.length) {
      const ini = diasOrd[0], fim = diasOrd[diasOrd.length - 1], serie = [];
      for (let d = new Date(ini + "T12:00"); d <= new Date(fim + "T12:00"); d.setDate(d.getDate() + 1)) { const k = d.toISOString().slice(0, 10); serie.push([k, porDia.get(k) || 0]); }
      const mx = Math.max(...serie.map((s) => s[1]));
      $("#g-dia").innerHTML = `<div class="colunas" style="--n:${serie.length}">${serie.map(([k, v]) => `
        <button class="col ${F.dia === k ? "on" : ""}" data-k="${k}" title="${br(k)}: ${v} itens" ${v ? "" : "disabled"}>
          <span class="col-v">${v || ""}</span><i style="height:${mx ? (v / mx) * 100 : 0}%"></i><span class="col-d">${k.slice(8)}/${k.slice(5, 7)}</span>
        </button>`).join("")}</div>`;
      $$("#g-dia .col").forEach((c) => (c.onclick = () => setF("dia", c.dataset.k)));
    } else $("#g-dia").innerHTML = `<p class="empty">Sem dados com esses filtros.</p>`;

    $("#g-status").innerHTML = barras(contar(L, (i) => i.st), { cor: (k) => COR_GRUPO[grupoStatus(k)], onClick: true, ativo: F.st, total: L.length });
    ligarBarras("#g-status", (k) => setF("st", k));
    renderCategorias(L, lista);
    $("#g-gv").innerHTML = barras(porGv, { cor: corGv, onClick: true, ativo: F.gv, total: nCh });
    ligarBarras("#g-gv", (k) => setF("gv", k));

    // tempo por etapa (chamado, não item)
    const cs = [...chamados.values()].map((l) => l[0]);
    const etapas = [
      ["Abertura → avaliação", cs.filter((c) => c.da && c.dav).map((c) => dias(c.da, c.dav))],
      ["Avaliação → término", cs.filter((c) => c.dav && c.dte).map((c) => dias(c.dav, c.dte))],
      ["Abertura → término", cs.filter((c) => c.da && c.dte).map((c) => dias(c.da, c.dte))],
      ["Em aberto há (pendentes)", cs.filter((c) => c.da && grupoStatus(c.st) !== "encerrado").map((c) => dias(c.da, hoje))],
    ];
    $("#g-tempo").innerHTML = `<dl class="tempos">${etapas.map(([n, l]) => `<div><dt>${n}</dt><dd>${l.length ? media(l).toFixed(1) + " d" : "—"}<small>${l.length ? fmt(l.length) + " chamados" : "nenhum ainda"}</small></dd></div>`).join("")}</dl>`;

    // unidades
    const porUnid = contar(L.filter((i) => i.uid), (i) => i.uid).slice(0, 12);
    const semUnid = L.filter((i) => !i.uid).length;
    $("#unid-sub").textContent = `Clique para filtrar.${semUnid ? ` ${fmt(semUnid)} itens vieram sem unidade na fonte.` : ""}`;
    $("#g-unid").innerHTML = barras(porUnid.map(([k, v]) => [k, v]), { onClick: true, ativo: F.uid, cor: (k) => (L.some((i) => i.uid === k && grupoStatus(i.st) === "pendente") ? "var(--ng-orange)" : "var(--ng-teal)") })
      .replace(/<span class="bar-lbl" title="([^"]*)">[^<]*<\/span>/g, (m, k) => `<span class="bar-lbl">${esc(unidadeDe({ uid: k }).label)}</span>`);
    ligarBarras("#g-unid", (k) => setF("uid", k));

    renderMapaEstado(L);
    renderPredio(L);
    renderAgendamento();
    renderTabela(L);
  }

  // ---------- chamados por categoria (toggle chamados/itens, empilhado por gravidade) ----------
  function corGv(g) { return g.startsWith("1") ? "var(--vm-red)" : g === "2" ? "var(--ng-orange)" : g === "3" ? "var(--vm-gold)" : "#9aa8a5"; }
  let modoCat = "chamados", catAberta = null;
  $$("#cat-modo button").forEach((b) => (b.onclick = () => { modoCat = b.dataset.m; $$("#cat-modo button").forEach((x) => x.classList.toggle("active", x === b)); render(); }));
  function renderCategorias(L, lista) {
    const porCh = modoCat === "chamados";
    const linhas = new Map(); // cat -> {total, gv:{}}
    const somar = (cat, gv) => { const r = linhas.get(cat) || { total: 0, gv: {} }; r.total++; r.gv[gv] = (r.gv[gv] || 0) + 1; linhas.set(cat, r); };
    if (porCh) lista.forEach((l) => new Set(l.map((i) => i.cat)).forEach((c) => somar(c, l[0].gv)));
    else L.forEach((i) => somar(i.cat, i.gv));
    const total = porCh ? lista.length : L.length;
    const ord = [...linhas.entries()].sort((a, b) => b[1].total - a[1].total);
    const max = ord[0]?.[1].total || 1;
    const gvs = [...new Set(L.map((i) => i.gv))].sort();
    $("#cat-leg").innerHTML = gvs.map((g) => `<span><i class="sw" style="background:${corGv(g)}"></i>Gravidade ${esc(g.replace(" (mais urgente)", ""))}</span>`).join("");
    if (!ord.length) { $("#g-cat").innerHTML = `<p class="empty">Sem dados com esses filtros.</p>`; return; }
    $("#g-cat").innerHTML = `<div class="cat-tab"><div class="cat-cab"><span>Categoria</span><span></span><span class="num">Qtde.</span><span class="num">% total</span></div>
      ${ord.map(([c, r]) => {
        const aberta = catAberta === c;
        let det = "";
        if (aberta) {
          const fonte = L.filter((i) => i.cat === c);
          const probs = porCh
            ? contar([...new Map(fonte.map((i) => [i.id + "|" + (i.det || "—"), i])).values()], (i) => i.det || "Sem detalhe")
            : contar(fonte, (i) => i.det || "Sem detalhe");
          det = `<div class="cat-det"><div class="cat-det-cab"><span>Problemas relatados em <b>${esc(c)}</b> · por ${porCh ? "chamado" : "item"} · % sobre ${fmt(r.total)}</span>
              <button class="btn ghost sm" data-filtrar="${esc(c)}">${F.cat === c ? "Remover filtro" : "Filtrar a tela por esta categoria"}</button></div>
            ${barras(probs, { total: r.total, cor: "var(--ng-teal)" })}</div>`;
        }
        return `<button class="cat-row ${aberta ? "on" : ""} ${F.cat === c ? "filtro" : ""}" data-cat="${esc(c)}">
            <span class="cat-nome"><i class="seta">${aberta ? "▾" : "▸"}</i>${esc(c)}</span>
            <span class="cat-bar" style="width:${(r.total / max) * 100}%">${gvs.filter((g) => r.gv[g]).map((g) => `<i style="flex:${r.gv[g]};background:${corGv(g)}" title="Gravidade ${esc(g)}: ${r.gv[g]}"></i>`).join("")}</span>
            <span class="num"><b>${fmt(r.total)}</b></span><span class="num muted">${(100 * r.total / total).toFixed(1).replace(".", ",")}%</span>
          </button>${det}`;
      }).join("")}</div>`;
    $$("#g-cat .cat-row").forEach((b) => (b.onclick = () => { catAberta = catAberta === b.dataset.cat ? null : b.dataset.cat; renderCategorias(L, lista); }));
    $$("#g-cat [data-filtrar]").forEach((b) => (b.onclick = (e) => { e.stopPropagation(); setF("cat", b.dataset.filtrar); }));
  }

  // ---------- prédio esquemático (2 torres · térreo + 17 · 11 aptos por andar) ----------
  const APTOS = 11;
  // "Na esteira" = apto com chamado ainda pendente (Inserido/Avaliado), mesmo
  // critério do matiasdev; "Acumulado" = apto que já teve algum chamado.
  let modoPredio = "esteira";
  $$("#predio-modo button").forEach((b) => (b.onclick = () => {
    modoPredio = b.dataset.modo;
    $$("#predio-modo button").forEach((x) => { x.classList.toggle("active", x === b); x.setAttribute("aria-pressed", x === b); });
    renderPredio(filtrados());
  }));
  // coluna 1–6 = bloco 1 (finais 01–06), 7–11 = bloco 2 (finais 01–05)
  const rotApto = (andar, col) => {
    const lado = col <= 6 ? 1 : 2, fim = lado === 1 ? col : col - 6;
    return `bloco ${lado} · ${andar === 0 ? "T" : andar}${String(fim).padStart(2, "0")}`;
  };
  function renderPredio(L) {
    const porUid = new Map();
    L.forEach((i) => { if (i.uid) (porUid.get(i.uid) || porUid.set(i.uid, []).get(i.uid)).push(i); });
    const celulas = new Map(); // "A|12|3" -> { uid, itens }
    let semVinculo = 0;
    for (const [uid, its] of porUid) {
      const u = UN.get(uid);
      if (!u) { semVinculo++; continue; }
      celulas.set(`${u.torre}|${u.andar}|${u.col}`, { uid, its });
    }
    $("#predio-sub").innerHTML = celulas.size
      ? `${modoPredio === "esteira" ? "Na esteira: apartamentos com chamado pendente (Inserido ou Avaliado), número = chamados pendentes." : "Acumulado: apartamentos que já tiveram chamado, número = total de chamados."}${semVinculo ? ` ${fmt(semVinculo)} unidades ainda sem torre/apartamento.` : ""} Clique num apartamento para filtrar a tela.`
      : `<span class="alerta-txt">Esquema com térreo + 17 pavimentos e 11 apartamentos por andar (bloco 1 com 6, bloco 2 com 5). Nenhuma das ${fmt(semVinculo)} unidades com chamado tem bloco/apartamento conhecido ainda: a unidade vem da extranet (rode <code>npm run agendamento</code>) ou de <code>data/raw/unidades_nassau.json</code>.</span>`;
    const torre = (t) => {
      let linhas = "", totT = 0, pendT = 0;
      for (let a = ANDARES; a >= 0; a--) {
        let cels = "", totA = 0;
        for (let f = 1; f <= APTOS; f++) {
          const c = celulas.get(`${t}|${a}|${f}`), r = rotApto(a, f);
          if (!c) { cels += `<span class="apto" title="Torre ${t} · Apto ${r}: sem chamado"></span>`; continue; }
          const ch = new Set(c.its.map((i) => i.id)).size;
          const pend = c.its.filter((i) => grupoStatus(i.st) === "pendente");
          const chPend = new Set(pend.map((i) => i.id)).size;
          let n, cls;
          if (modoPredio === "esteira") {
            if (!chPend) { cels += `<span class="apto" title="Torre ${t} · Apto ${r}: sem chamado pendente (${ch} no acumulado)"></span>`; continue; }
            n = chPend; cls = pend.some((i) => i.gv.startsWith("1")) ? "g1" : "pend";
          } else {
            n = ch; cls = ch >= 4 ? "ac3" : ch >= 2 ? "ac2" : "ac1";
          }
          totA += n; totT += n; pendT++;
          cels += `<button class="apto ${cls} ${F.uid === c.uid ? "sel" : ""}" data-uid="${esc(c.uid)}" title="Torre ${t} · Apto ${r}: ${ch} chamado(s) no acumulado, ${chPend} pendente(s)">${n}</button>`;
        }
        linhas += `<div class="andar"><span class="andar-n">${a === 0 ? "Térreo" : a + "º"}</span>${cels}<span class="andar-t">${totA || ""}</span></div>`;
      }
      const cab = `<div class="andar cab blocos"><span class="andar-n"></span><span class="bloco-tit" style="grid-column:span 6">Bloco ${t}1</span><span class="bloco-tit" style="grid-column:span 5">Bloco ${t}2</span><span class="andar-t"></span></div>
        <div class="andar cab"><span class="andar-n"></span>${Array.from({ length: APTOS }, (_, i) => `<span class="${i === 6 ? "div-bloco" : ""}">${String(i < 6 ? i + 1 : i - 5).padStart(2, "0")}</span>`).join("")}<span class="andar-t">Σ</span></div>`;
      const pl = (n, um, varios) => `${fmt(n)} ${n === 1 ? um : varios}`;
      const resumo = modoPredio === "esteira"
        ? `${pl(pendT, "apto", "aptos")} na esteira · ${pl(totT, "chamado pendente", "chamados pendentes")}`
        : `${pl(pendT, "apto", "aptos")} com chamado · ${pl(totT, "chamado", "chamados")} no acumulado`;
      return `<div class="predio-torre"><div class="predio-tit"><b>Torre ${t}</b><span>${resumo}</span></div>
        <div class="predio-corpo"><div class="coberta"></div>${cab}${linhas}<div class="chao"></div></div></div>`;
    };
    const sw = (cor, txt, borda = "") => `<span><i class="sw" style="background:${cor};${borda}"></i>${txt}</span>`;
    $("#predio-leg").innerHTML = (modoPredio === "esteira"
      ? [sw("#fff", "Sem pendência", "border:1px solid #d8e0de"), sw("var(--vm-gold)", "Pendente"), sw("var(--vm-red)", "Pendente com gravidade 1")]
      : [sw("#fff", "Nunca teve chamado", "border:1px solid #d8e0de"), sw("#a8e0da", "1 chamado"), sw("#3fb8ad", "2 a 3"), sw("#016354", "4 ou mais")]).join("");
    $("#predios").innerHTML = torre("A") + torre("B");
    $$("#predios .apto[data-uid]").forEach((b) => (b.onclick = () => setF("uid", b.dataset.uid)));
    renderDetalheApto(L);
  }

  // Detalhamento dos chamados do apto clicado no prédio esquemático
  function renderDetalheApto(L) {
    const el = $("#predio-det"), u = F.uid && UN.get(F.uid);
    if (!u) { el.hidden = true; el.innerHTML = ""; renderDetalheApto.ultimo = ""; return; }
    const its = L.filter((i) => i.uid === F.uid);
    const porCham = new Map();
    its.forEach((i) => (porCham.get(i.id) || porCham.set(i.id, []).get(i.id)).push(i));
    const chams = [...porCham.entries()].sort(([, a], [, b]) => (b[0].da || "").localeCompare(a[0].da || ""));
    const pend = chams.filter(([, c]) => c.some((i) => grupoStatus(i.st) === "pendente")).length;
    const pl = (n, um, varios) => `${fmt(n)} ${n === 1 ? um : varios}`;
    const blocos = chams.map(([id, c]) => {
      const p = c[0], h = hist[id];
      const ev = h?.ev?.length
        ? h.ev.map(([d, st, us]) => `<li><b>${esc(st)}</b><span>${br(d)}${us ? " · " + esc(us) : ""}</span></li>`).join("")
        : `<li class="muted">Sem mudanças de status registradas.</li>`;
      const gv = c.map((i) => i.gv).filter(Boolean).sort()[0] || "";
      return `<div class="det-cham">
        <div class="det-topo"><b class="mono">Chamado ${esc(id)}</b>${badgeStatus(p.st)}
          ${gv.startsWith("1") ? `<span class="badge b-red">Gravidade 1</span>` : gv ? `<span class="muted small">Gravidade ${esc(gv)}</span>` : ""}
          <span class="muted small">Aberto em ${br(p.da)} · ${p.da ? pl(dias(p.da, p.dte || hoje), "dia", "dias") : "—"}${p.tc ? " · " + esc(p.tc) : ""}</span></div>
        <div class="hist-box">
          <div><h3>Itens (${c.length})</h3><ul class="itens-cham">${c.map((i) => `<li>${esc(i.det || i.pb)} <span class="muted">· ${esc(i.cat || "")} · ${esc(i.st)}</span></li>`).join("")}</ul>
            <p class="muted small">Avaliação: ${br(p.dav)} · Término: ${br(p.dte)} · Procedente: ${esc(p.pr || "não avaliado")}</p></div>
          <div><h3>Histórico</h3><ol class="linha-tempo">${ev}</ol></div>
        </div></div>`;
    }).join("");
    el.hidden = false;
    el.innerHTML = `<div class="det-head"><div><h3>${esc(u.label)}</h3><p class="card-sub">${pl(chams.length, "chamado", "chamados")} · ${pl(pend, "pendente", "pendentes")}. A tela inteira está filtrada por este apartamento.</p></div>
      <button type="button" class="btn ghost sm" id="predio-det-fechar">Fechar ✕</button></div>
      ${blocos || `<p class="empty">Nenhum chamado deste apartamento com os filtros atuais.</p>`}`;
    $("#predio-det-fechar").onclick = () => setF("uid", F.uid);
    if (renderDetalheApto.ultimo !== F.uid) el.scrollIntoView({ behavior: "smooth", block: "nearest" });
    renderDetalheApto.ultimo = F.uid;
  }

  // ---------- tabela ----------
  const badgeStatus = (s) => `<span class="badge ${{ pendente: "b-orange", andamento: "b-gold", encerrado: "b-teal" }[grupoStatus(s)]}">${esc(s)}</span>`;
  function renderTabela(L) {
    const ord = [...L].sort((a, b) => (b.da || "").localeCompare(a.da || "") || b.id.localeCompare(a.id));
    const paginas = Math.max(1, Math.ceil(ord.length / POR_PAGINA));
    pagina = Math.min(pagina, paginas - 1);
    const vis = ord.slice(pagina * POR_PAGINA, (pagina + 1) * POR_PAGINA);
    $("#tab-sub").textContent = `${fmt(ord.length)} itens, mais recentes primeiro. Clique numa linha para ver o histórico do chamado.`;
    $("#tabela").innerHTML = `<thead><tr><th>Chamado</th><th>Abertura</th><th>Unidade</th><th>Tipo</th><th>Categoria</th><th>Problema</th><th>Gravidade</th><th>Status</th><th class="num">Dias</th></tr></thead>
      <tbody>${vis.map((i) => `<tr data-id="${esc(i.id)}">
        <td class="mono"><b>${esc(i.id)}</b></td><td class="mono">${br(i.da)}</td><td>${esc(unidadeDe(i).label)}</td>
        <td>${esc(i.tc)}</td><td>${esc(i.cat)}</td><td class="desc">${esc(i.det || i.pb)}</td>
        <td>${i.gv.startsWith("1") ? `<span class="badge b-red">1</span>` : esc(i.gv)}</td><td>${badgeStatus(i.st)}</td>
        <td class="num mono">${i.da ? dias(i.da, i.dte || hoje) : "—"}</td></tr>`).join("") || `<tr><td colspan="9" class="empty">Nenhum item com esses filtros.</td></tr>`}</tbody>`;
    $$("#tabela tbody tr[data-id]").forEach((tr) => (tr.onclick = () => abrirHistorico(tr, tr.dataset.id)));
    $("#pager").innerHTML = paginas > 1 ? `<button class="btn ghost sm" data-p="-1" ${pagina ? "" : "disabled"}>‹ Anterior</button><span>Página ${pagina + 1} de ${paginas}</span><button class="btn ghost sm" data-p="1" ${pagina < paginas - 1 ? "" : "disabled"}>Próxima ›</button>` : "";
    $$("#pager [data-p]").forEach((b) => (b.onclick = () => { pagina += +b.dataset.p; renderTabela(filtrados()); }));
  }

  function abrirHistorico(tr, id) {
    const aberto = tr.nextElementSibling?.classList.contains("hist");
    $$("#tabela tr.hist").forEach((x) => x.remove());
    $$("#tabela tr.sel").forEach((x) => x.classList.remove("sel"));
    if (aberto) return;
    tr.classList.add("sel");
    const h = hist[id], doCham = itens.filter((i) => i.id === id);
    const ev = h?.ev?.length ? h.ev.map(([d, s, u]) => `<li><b>${esc(s)}</b><span>${br(d)}${u ? " · " + esc(u) : ""}</span></li>`).join("") : `<li class="muted">A fonte ainda não registrou mudanças de status para este chamado.</li>`;
    tr.insertAdjacentHTML("afterend", `<tr class="hist"><td colspan="9"><div class="hist-box">
      <div><h3>Histórico do chamado ${esc(id)}</h3><ol class="linha-tempo">${ev}</ol></div>
      <div><h3>Itens deste chamado (${doCham.length})</h3><ul class="itens-cham">${doCham.map((i) => `<li>${esc(i.pb)} <span class="muted">· ${esc(i.st)}</span></li>`).join("")}</ul>
      <p class="muted small">Avaliação: ${br(doCham[0].dav)} · Término: ${br(doCham[0].dte)} · Procedente: ${esc(doCham[0].pr || "não avaliado")}</p></div>
    </div></td></tr>`);
  }

  // ---------- agendamento (extranet) ----------
  function renderAgendamento() {
    const el = $("#agendamento");
    if (!ag) {
      el.innerHTML = `<div class="empty-state">A extranet ainda não foi conectada. Rode <code>npm run agendamento</code> e faça login na janela do Chrome que abrir.</div>`;
      return;
    }
    if (!ag.itens.length) { el.innerHTML = `<p class="empty">Nenhum chamado do Nassau Garden aguardando agendamento (atualizado em ${quando(ag.atualizado_em)}).</p>`; return; }
    const ord = [...ag.itens].sort((a, b) => (a.prazo || "9").localeCompare(b.prazo || "9") || a.numero.localeCompare(b.numero));
    const atras = (i) => (i.prazo && i.prazo < hoje ? dias(i.prazo, hoje) : 0);
    const unTxt = (i) => { const u = unidadeDoTexto(i.unidade); return u ? u.label : i.unidade || "Não informada"; };
    el.innerHTML = `<p class="card-sub ag-resumo"><b>${fmt(ag.total)}</b> chamados aguardando agendamento · <b class="late">${fmt(ag.atrasados)}</b> com prazo vencido · atualizado em ${quando(ag.atualizado_em)}. Mais atrasados primeiro.</p>
      <div class="scroll-x ag-lista"><table class="table"><thead><tr><th>Chamado</th><th>Unidade</th><th>Abertura</th><th>Prazo</th><th class="num">Dias de atraso</th><th>Status</th></tr></thead><tbody>${ord.map((i) => `
      <tr><td class="mono"><b>${esc(i.numero)}</b></td><td>${esc(unTxt(i))}</td><td class="mono">${br(i.abertura)}</td>
      <td class="mono ${atras(i) ? "late" : ""}">${br(i.prazo)}</td><td class="num mono ${atras(i) ? "late" : ""}">${atras(i) || "—"}</td><td>${esc(i.status)}</td></tr>`).join("")}</tbody></table></div>`;
  }

  // ---------- exportar ----------
  $("#btn-csv").onclick = () => {
    const cols = [["Chamado", (i) => i.id], ["Abertura", (i) => i.da], ["Unidade", (i) => unidadeDe(i).label], ["Tipo de chamado", (i) => i.tc], ["Categoria", (i) => i.cat], ["Problema", (i) => i.pb],
      ["Gravidade", (i) => i.gv], ["Status", (i) => i.st], ["Procedente", (i) => i.pr], ["Avaliação", (i) => i.dav], ["Término", (i) => i.dte], ["Avaliação do cliente", (i) => i.ac]];
    const cel = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const csv = [cols.map((c) => cel(c[0])).join(";"), ...filtrados().map((i) => cols.map(([, f]) => cel(f(i))).join(";"))].join("\r\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" }));
    a.download = `assistencia-tecnica-nassau-garden-${hoje}.csv`; a.click();
  };

  // ---------- imagens JPEG (html2canvas carregado só quando pedido) ----------
  let html2canvasP = null;
  const carregarHtml2canvas = () => (html2canvasP ||= new Promise((ok, falha) => {
    const sc = document.createElement("script");
    sc.src = "https://cdn.jsdelivr.net/npm/html2canvas-pro@1.5.8/dist/html2canvas-pro.min.js";
    sc.onload = () => ok(window.html2canvas);
    sc.onerror = () => { html2canvasP = null; falha(new Error("não foi possível carregar o gerador de imagem (sem internet?)")); };
    document.head.appendChild(sc);
  }));
  // Fotografa `alvo` (até o fim de `ate`, se dado) e baixa como JPEG com margem.
  // Elementos .no-jpg (botões) ficam de fora; `preparar` ajusta a página antes e
  // devolve uma função que desfaz; `onclone` mexe só na cópia usada na foto.
  async function baixarJpeg(bt, { alvo, ate = null, nome, preparar = null, onclone = null }) {
    const txt = bt.textContent;
    bt.disabled = true; bt.textContent = "Gerando…";
    let desfazer = null;
    try {
      const h2c = await carregarHtml2canvas();
      await document.fonts?.ready;
      desfazer = preparar?.();
      const fundo = getComputedStyle(document.body).backgroundColor || "#ffffff";
      const r0 = alvo.getBoundingClientRect(), r1 = (ate || alvo).getBoundingClientRect();
      const foto = await h2c(alvo, {
        backgroundColor: fundo, scale: 2, useCORS: true,
        height: Math.ceil(r1.bottom - r0.top),
        ignoreElements: (el) => el.classList?.contains("no-jpg"),
        onclone: (doc) => {
          if (ate) { // o que vem depois de `ate` não entra na imagem
            const c = doc.getElementById(ate.id);
            for (let el = c.nextElementSibling; el; el = el.nextElementSibling) el.style.visibility = "hidden";
          }
          onclone?.(doc);
        },
      });
      const m = 48, canvas = document.createElement("canvas");
      canvas.width = foto.width + 2 * m; canvas.height = foto.height + 2 * m;
      const g = canvas.getContext("2d");
      g.fillStyle = fundo; g.fillRect(0, 0, canvas.width, canvas.height);
      g.drawImage(foto, m, m);
      const a = document.createElement("a");
      a.href = canvas.toDataURL("image/jpeg", 0.92);
      a.download = nome;
      a.click();
      bt.textContent = txt;
    } catch (e) {
      console.error(e);
      bt.textContent = "Falhou, tente de novo";
      setTimeout(() => (bt.textContent = txt), 2500);
    } finally {
      desfazer?.();
      bt.disabled = false;
    }
  }

  // Indicadores + prédio: do topo da aba até o fim do cartão do prédio
  $("#btn-predio-jpg").onclick = () => baixarJpeg($("#btn-predio-jpg"), {
    alvo: $("#aba-chamados"), ate: $("#card-predio"),
    nome: `indicadores-predio-${modoPredio}-nassau-garden-${hoje}.jpg`,
    onclone: (doc) => {
      doc.getElementById("predio-sub").textContent = `${modoPredio === "esteira" ? "Na esteira" : "Acumulado"} · gerado em ${br(hoje)}${F.uid && UN.get(F.uid) ? " · " + UN.get(F.uid).label : ""}`;
    },
  });

  // Chamados por categoria: todas as categorias, sem a rolagem
  $("#btn-cat-jpg").onclick = () => baixarJpeg($("#btn-cat-jpg"), {
    alvo: $("#card-cat"),
    nome: `chamados-por-categoria-${modoCat}-nassau-garden-${hoje}.jpg`,
    preparar: () => { const c = $("#card-cat"); c.classList.add("exportando"); return () => c.classList.remove("exportando"); },
    onclone: (doc) => {
      doc.getElementById("cat-sub").textContent = `Contagem por ${modoCat === "chamados" ? "chamados" : "itens"}${F.cat ? " · filtro: " + F.cat : ""} · gerado em ${br(hoje)}`;
    },
  });

  // Aguardando agendamento: lista inteira, sem a rolagem
  $("#btn-ag-jpg").onclick = () => baixarJpeg($("#btn-ag-jpg"), {
    alvo: $("#card-agendamento"),
    nome: `aguardando-agendamento-nassau-garden-${hoje}.jpg`,
    preparar: () => { const c = $("#card-agendamento"); c.classList.add("exportando"); return () => c.classList.remove("exportando"); },
    onclone: (doc) => {
      doc.getElementById("ag-sub").textContent = `Direto da extranet (Gestão de Agendamento) · gerado em ${br(hoje)}`;
    },
  });

  // ---------- mapa ----------
  let svgEl = null, baseVB = null, vb = null;
  const TORRES = { A: "#c1", B: "#c2" };
  function montarMapa() {
    const mapas = window.NG_MAPAS || {}, chaves = Object.keys(mapas);
    const sel = $("#mapa-sel");
    sel.innerHTML = chaves.map((k) => `<option value="${k}">${esc(mapas[k].titulo)}</option>`).join("");
    sel.onchange = () => desenhar(sel.value);
    if (chaves.length) desenhar(chaves[0]); else $("#mapa").innerHTML = `<p class="empty">Nenhum mapa em assets/mapas.</p>`;
    ligarPanZoom();
  }
  function desenhar(k) {
    $("#mapa").innerHTML = window.NG_MAPAS[k].svg;
    svgEl = $("#mapa svg");
    svgEl.removeAttribute("width"); svgEl.removeAttribute("height");
    const v = svgEl.viewBox.baseVal; baseVB = [v.x, v.y, v.width, v.height]; vb = [...baseVB]; aplicarVB();
    Object.entries(TORRES).forEach(([t, s]) => { const el = $(s, svgEl); if (el) { el.classList.add("zona"); el.dataset.torre = t; } });
    svgEl.insertAdjacentHTML("beforeend", `<g id="marcadores"></g>`);
    renderMapaEstado(filtrados());
  }
  function renderMapaEstado(L) {
    const vinculados = UN.size;
    const comUid = new Set(L.filter((i) => i.uid).map((i) => i.uid));
    const mapeadas = [...comUid].filter((u) => UN.has(u)).length;
    $("#mapa-sub").innerHTML = vinculados
      ? `${fmt(mapeadas)} de ${fmt(comUid.size)} unidades com chamado já estão vinculadas a torre/apartamento.`
      : `<span class="alerta-txt">As fontes ainda não dizem a torre e o apartamento de cada unidade (só um id interno). Preencha <code>data/raw/unidades_nassau.json</code> para os chamados aparecerem nas torres.</span>`;
    if (!svgEl) return;
    const g = $("#marcadores", svgEl); g.innerHTML = "";
    for (const [t, s] of Object.entries(TORRES)) {
      const el = $(s, svgEl); if (!el) continue;
      const pend = L.filter((i) => grupoStatus(i.st) === "pendente" && unidadeDe(i).torre === t);
      el.classList.toggle("z1", pend.length > 0);
      if (pend.length) {
        const bb = el.getBBox();
        g.insertAdjacentHTML("beforeend", `<g class="marcador" transform="translate(${bb.x + bb.width / 2},${bb.y + bb.height / 2 + 60})"><circle r="56" fill="#ff7700"/><text>${pend.length}</text></g>`);
      }
    }
  }
  function aplicarVB() { svgEl?.setAttribute("viewBox", vb.join(" ")); }
  function ligarPanZoom() {
    const box = $("#mapa"); let ini = null;
    const escala = () => { const r = box.getBoundingClientRect(); return Math.max(vb[2] / r.width, vb[3] / r.height); };
    const zoom = (f, cx = vb[0] + vb[2] / 2, cy = vb[1] + vb[3] / 2) => {
      const w = Math.min(baseVB[2] * 1.2, Math.max(baseVB[2] / 12, vb[2] * f)), k = w / vb[2];
      vb = [cx - (cx - vb[0]) * k, cy - (cy - vb[1]) * k, vb[2] * k, vb[3] * k]; aplicarVB();
    };
    box.addEventListener("wheel", (e) => {
      e.preventDefault(); const r = box.getBoundingClientRect(), s = escala();
      const offX = (r.width * s - vb[2]) / 2, offY = (r.height * s - vb[3]) / 2;
      zoom(e.deltaY > 0 ? 1.15 : 1 / 1.15, vb[0] - offX + (e.clientX - r.left) * s, vb[1] - offY + (e.clientY - r.top) * s);
    }, { passive: false });
    box.addEventListener("pointerdown", (e) => { ini = { x: e.clientX, y: e.clientY, vb: [...vb], s: escala() }; box.classList.add("arrastando"); });
    window.addEventListener("pointermove", (e) => { if (!ini) return; vb = [ini.vb[0] - (e.clientX - ini.x) * ini.s, ini.vb[1] - (e.clientY - ini.y) * ini.s, vb[2], vb[3]]; aplicarVB(); });
    window.addEventListener("pointerup", () => { ini = null; box.classList.remove("arrastando"); });
    $$("[data-zoom]").forEach((b) => (b.onclick = () => (b.dataset.zoom === "fit" ? ((vb = [...baseVB]), aplicarVB()) : zoom(b.dataset.zoom === "in" ? 1 / 1.4 : 1.4))));
  }

  // ---------- aba NPS ----------
  function renderNps() {
    const el = $("#nps");
    if (!nps) { el.innerHTML = `<div class="card empty-state">Os dados de NPS ainda não foram gerados. Rode <code>npm run atualizar</code>.</div>`; return; }
    const P = nps.pesquisas.filter((p) => (!F.de || (p.data || p.prev) >= F.de) && (!F.ate || (p.data || p.prev) <= F.ate));
    if (!nps.pesquisas.length) {
      el.innerHTML = `<div class="card empty-state"><h2>Nenhuma pesquisa de NPS do Nassau Garden ainda</h2>
        <p>As views de NPS do portal (atualizadas em ${quando(nps.atualizado_em)}) ainda não têm pesquisas deste empreendimento.<br>
        As pesquisas são feitas 3 e 18 meses após a entrega. Quando aparecerem, esta aba mostra o NPS, as notas, o que os clientes citam e a tratativa dos detratores.</p></div>`;
      return;
    }
    const R = P.filter((p) => p.nota != null);
    const prom = R.filter((p) => p.nota >= 9).length, det = R.filter((p) => p.nota <= 6).length, neu = R.length - prom - det;
    const score = R.length ? Math.round(((prom - det) / R.length) * 100) : null;
    const dist = Array.from({ length: 11 }, (_, n) => [String(n), R.filter((p) => p.nota === n).length]);
    const ids = new Set(P.map((p) => p.id));
    const fb = nps.feedbacks.filter((f) => ids.has(f.id));
    const ciclos = nps.ciclos.filter((c) => ids.has(c.id));
    el.innerHTML = `<div class="kpis">
        ${kpi("NPS", score ?? "—", `${fmt(R.length)} respostas`, score != null && score < 50 ? "warn" : "")}
        ${kpi("Promotores (9-10)", fmt(prom), `${pct(prom, R.length)}%`)}
        ${kpi("Neutros (7-8)", fmt(neu), `${pct(neu, R.length)}%`, "gold")}
        ${kpi("Detratores (0-6)", fmt(det), `${pct(det, R.length)}%`, det ? "alert" : "")}
        ${kpi("Pesquisas previstas", fmt(P.length), `${pct(R.length, P.length)}% respondidas`)}
      </div>
      <div class="grid-2-1">
        <div class="card"><h2>Distribuição das notas</h2>${barras(dist, { max: Math.max(1, ...dist.map((d) => d[1])), cor: (k) => (+k >= 9 ? "var(--ng-teal)" : +k >= 7 ? "var(--vm-gold)" : "var(--vm-red)") })}</div>
        <div class="card"><h2>O que os clientes citam</h2>
          <h3 class="sub-h">Ressalvas</h3>${barras(contar(fb.filter((f) => f.tipo === "R"), (f) => f.fb).slice(0, 6), { cor: "var(--vm-red)" })}
          <h3 class="sub-h">Elogios</h3>${barras(contar(fb.filter((f) => f.tipo === "E"), (f) => f.fb).slice(0, 6))}</div>
      </div>
      <div class="card"><h2>Detratores e tratativa</h2><div class="scroll-x"><table class="table"><thead><tr><th>Data</th><th>Unidade</th><th>Pesquisa</th><th class="num">Nota</th><th>Motivo</th><th>Status da tratativa</th><th>Responsável</th><th>Fechamento</th></tr></thead><tbody>
        ${R.filter((p) => p.nota <= 6).map((p) => { const c = ciclos.find((x) => x.id === p.id); return `<tr><td class="mono">${br(p.data)}</td><td>${esc(p.un)}</td><td>${p.ponto ? p.ponto + " meses" : "—"}</td><td class="num"><span class="badge b-red">${p.nota}</span></td><td class="desc">${esc(p.motivo || "—")}</td><td>${esc(c?.status || "Sem ciclo")}</td><td>${esc(c?.resp || "—")}</td><td class="mono">${br(c?.data_fech)}</td></tr>`; }).join("") || `<tr><td colspan="8" class="empty">Nenhum detrator no período.</td></tr>`}
      </tbody></table></div></div>`;
  }

  // ---------- abas ----------
  $$(".abas button").forEach((b) => (b.onclick = () => {
    $$(".abas button").forEach((x) => x.classList.toggle("active", x === b));
    const nps_ = b.dataset.aba === "nps";
    $("#aba-chamados").hidden = nps_; $("#aba-nps").hidden = !nps_;
    $$(".so-chamados").forEach((e) => (e.style.display = nps_ ? "none" : ""));
    if (nps_) renderNps();
  }));
  ["#f-de", "#f-ate"].forEach((s) => $(s).addEventListener("input", () => !$("#aba-nps").hidden && renderNps()));

  montarMapa();
  render();
})();
