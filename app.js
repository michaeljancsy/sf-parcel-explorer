{
const { query, queryIn, F } = window.PBI;
const LB = window.LABELS;
const $ = (id) => document.getElementById(id);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const TYPES = {}; // table -> field -> type
for (const [t, fs] of Object.entries(window.SCHEMA)) { TYPES[t] = {}; for (const [f, ty] of fs) TYPES[t][f] = ty; }
const cols = (t, pred) => window.SCHEMA[t].map((f) => f[0]).filter((f) => !pred || pred(f));
const STAGE_COLORS = { plan: "#3b6fd8", permit: "#e08a1e", build: "#8a3fd1", done: "#1f9d5a", dead: "#9a9a9a", other: "#555555" };
const PARCELS_URL = "https://data.sf.gov/resource/acdm-wktn.geojson";
const PARCEL_MIN_ZOOM = 16;
let showEmpty = false;

// ---------- formatting ----------
const MS_DAY = 86400000;
function fmtDate(v) {
  if (v == null || v === "") return "";
  let d;
  if (typeof v === "number") d = new Date(v);
  else if (/^\d{4}-\d{2}-\d{2}/.test(v)) d = new Date(v.slice(0, 10) + "T00:00:00Z");
  else return String(v);
  if (isNaN(d)) return String(v);
  return d.toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" });
}
const dateMs = (v) => (typeof v === "number" ? v : v && /^\d{4}-\d{2}-\d{2}/.test(v) ? Date.parse(v.slice(0, 10) + "T00:00:00Z") : null);
function fmt(table, f, v) {
  const ty = (TYPES[table] || {})[f];
  if (v == null || v === "") return "";
  if (f === "current_status" && LB.STATUS[v]) return LB.STATUS[v] + " (" + v + ")";
  if (ty === "date" || /_date$|^date_/.test(f) && typeof v === "number") return fmtDate(v);
  if (f === "current_status_date") return fmtDate(v);
  if (ty === "boolean") return v === true || v === 1 || v === "1" || v === "true" ? "Yes" : "No";
  if (typeof v === "number" && ty === "decimal") return Number.isInteger(v) ? String(v) : v.toFixed(2).replace(/\.?0+$/, "");
  return String(v);
}
const isFalse = (table, f, v) => (TYPES[table] || {})[f] === "boolean" && !(v === true || v === 1 || v === "1");
const hidden = (table, f, v) => !showEmpty && (v == null || v === "" || isFalse(table, f, v));

function kv(table, row, fields) {
  const items = fields.filter((f) => f in row && !hidden(table, f, row[f]));
  if (!items.length) return "";
  return '<dl class="kv">' + items.map((f) =>
    `<dt>${esc(LB.label(f))}</dt><dd${f === "description" ? ' class="desc"' : ""}>${esc(fmt(table, f, row[f]))}</dd>`).join("") + "</dl>";
}
function sections(table, row, defs) {
  const used = new Set();
  let html = "";
  for (const [title, spec] of defs) {
    const fields = typeof spec === "function" ? Object.keys(row).filter((f) => spec(f) && !used.has(f)) : spec;
    fields.forEach((f) => used.add(f));
    const body = kv(table, row, fields);
    if (body) html += `<h4>${esc(title)}</h4>` + body;
  }
  const rep = Object.keys(row).filter((f) => !used.has(f) && LB.REPORTING(f));
  rep.forEach((f) => used.add(f));
  const other = Object.keys(row).filter((f) => !used.has(f));
  const ob = kv(table, row, other);
  if (ob) html += `<details class="more"><summary>Other fields (${other.length})</summary>${ob}</details>`;
  const rb = kv(table, row, rep);
  if (rb) html += `<details class="more"><summary>Dashboard reporting fields (${rep.length})</summary>${rb}</details>`;
  return html;
}
function table(tbl, rows, fields, title) {
  if (!rows.length) return "";
  fields = fields || Object.keys(rows[0]);
  if (!showEmpty) fields = fields.filter((f) => rows.some((r) => r[f] != null && r[f] !== ""));
  return (title ? `<h4>${esc(title)} (${rows.length})</h4>` : "") +
    `<div class="scroll"><table><thead><tr>${fields.map((f) => `<th>${esc(LB.label(f))}</th>`).join("")}</tr></thead><tbody>` +
    rows.map((r) => `<tr>${fields.map((f) => `<td>${esc(fmt(tbl, f, r[f]))}</td>`).join("")}</tr>`).join("") + "</tbody></table></div>";
}
const badge = (status) => { const s = LB.stage(status); return `<span class="badge b-${s}">${esc(LB.STATUS[status] || status || "No status")}</span>`; };

// ---------- map ----------
const map = new maplibregl.Map({
  container: "map",
  style: "https://basemaps.cartocdn.com/gl/positron-gl-style/style.json",
  center: [-122.437, 37.758], zoom: 12, maxZoom: 20, hash: false,
});
map.addControl(new maplibregl.NavigationControl(), "top-right");
const mapRO = new ResizeObserver(() => map.resize());
mapRO.observe($("mapWrap"));
map.addControl(new maplibregl.ScaleControl({ unit: "imperial" }), "bottom-right");

const filters = { types: { project: true, permit: true }, stages: Object.fromEntries(Object.keys(STAGE_COLORS).map((s) => [s, true])), onlyUnits: false };
function renderLegend() {
  $("typeFilters").innerHTML = [["project", "Planning projects"], ["permit", "Building permits"]].map(([k, l]) =>
    `<label class="chk"><input type="checkbox" data-type="${k}" ${filters.types[k] ? "checked" : ""}> ${l} <span class="muted" id="cnt-${k}"></span></label>`).join("");
  $("stageFilters").innerHTML = '<div class="lg-title" style="margin-top:6px">Status</div>' + Object.keys(STAGE_COLORS).map((s) =>
    `<label class="chk"><input type="checkbox" data-stage="${s}" ${filters.stages[s] ? "checked" : ""}><span class="dot" style="background:${STAGE_COLORS[s]}"></span>${esc(LB.STAGE_NAMES[s])}</label>`).join("");
}
renderLegend();
$("legend").addEventListener("change", (e) => {
  const t = e.target;
  if (t.dataset.type) filters.types[t.dataset.type] = t.checked;
  if (t.dataset.stage) filters.stages[t.dataset.stage] = t.checked;
  if (t.id === "onlyUnits") filters.onlyUnits = t.checked;
  applyFilter();
});
function applyFilter() {
  if (!map.getLayer("pts")) return;
  const f = ["all",
    ["in", ["get", "k"], ["literal", Object.keys(filters.types).filter((k) => filters.types[k])]],
    ["in", ["get", "s"], ["literal", Object.keys(filters.stages).filter((k) => filters.stages[k])]]];
  if (filters.onlyUnits) f.push(["!=", ["get", "u"], 0]);
  map.setFilter("pts", f);
}

// Points cache (IndexedDB), keyed on the dataset's refresh date.
const idb = {
  open() { return new Promise((res, rej) => { const r = indexedDB.open("sfparcel", 1); r.onupgradeneeded = () => r.result.createObjectStore("kv"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); },
  async get(k) { const db = await this.open(); return new Promise((res) => { const r = db.transaction("kv").objectStore("kv").get(k); r.onsuccess = () => res(r.result); r.onerror = () => res(null); }); },
  async set(k, v) { const db = await this.open(); return new Promise((res) => { const tx = db.transaction("kv", "readwrite"); tx.objectStore("kv").put(v, k); tx.oncomplete = res; tx.onerror = res; }); },
};
let refreshMs = null;
async function loadPoints() {
  const note = $("loadNote");
  try {
    const rd = await query("refresh_date", ["refresh_date"]);
    refreshMs = rd[0] && rd[0].refresh_date;
    if (refreshMs) $("refreshNote").textContent = "Data last refreshed by the city on " + new Date(refreshMs).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "America/Los_Angeles" }) + " (Pacific).";
  } catch (e) { console.warn(e); }
  let cached = null;
  try { cached = await idb.get("points-v1"); } catch (e) {}
  let fc;
  if (cached && refreshMs && cached.refresh === refreshMs) { fc = cached.fc; note.textContent = ""; }
  else {
    let n1 = 0, n2 = 0;
    const upd = () => (note.textContent = `Loading map points from the city's data service… ${(n1 + n2).toLocaleString()} records`);
    const [pr, pm] = await Promise.all([
      query("project", ["project_id", "original_block_lot", "lat_representative", "lon_representative", "current_status", "address", "project_name", "net_units_planning_dbi"], null, { onPage: (n) => { n1 = n; upd(); } }),
      query("permit", ["permit_id", "original_block_lot", "lat_representative", "lon_representative", "current_status", "address", "net_units"], null, { onPage: (n) => { n2 = n; upd(); } }),
    ]);
    const feats = [];
    const add = (k, id, r, u, name) => {
      const lat = parseFloat(r.lat_representative), lon = parseFloat(r.lon_representative);
      if (!isFinite(lat) || !isFinite(lon)) return;
      feats.push({ type: "Feature", geometry: { type: "Point", coordinates: [+lon.toFixed(6), +lat.toFixed(6)] },
        properties: { k, id, b: r.original_block_lot || "", st: r.current_status || "", s: LB.stage(r.current_status), a: r.address || "", n: name || "", u: u || 0 } });
    };
    pr.forEach((r) => add("project", r.project_id, r, r.net_units_planning_dbi, r.project_name));
    pm.forEach((r) => add("permit", r.permit_id, r, r.net_units));
    fc = { type: "FeatureCollection", features: feats };
    try { await idb.set("points-v1", { refresh: refreshMs, fc }); } catch (e) {}
    note.textContent = "";
  }
  const counts = { project: 0, permit: 0 };
  fc.features.forEach((f) => counts[f.properties.k]++);
  for (const k in counts) { const el = $("cnt-" + k); if (el) el.textContent = counts[k].toLocaleString(); }
  const addLayer = () => {
    map.addSource("pts", { type: "geojson", data: fc });
    map.addLayer({ id: "pts", type: "circle", source: "pts", paint: {
      "circle-color": ["match", ["get", "s"], ...Object.entries(STAGE_COLORS).flat(), "#555"],
      "circle-radius": ["interpolate", ["linear"], ["zoom"], 10, ["interpolate", ["linear"], ["abs", ["get", "u"]], 0, 1.5, 100, 4, 1000, 8], 16, ["interpolate", ["linear"], ["abs", ["get", "u"]], 0, 5, 100, 9, 1000, 16]],
      "circle-opacity": 0.8, "circle-stroke-color": "#fff", "circle-stroke-width": ["interpolate", ["linear"], ["zoom"], 12, 0, 15, 1],
    } });
    applyFilter();
  };
  if (map.isStyleLoaded()) addLayer(); else map.once("load", addLayer);
}

// Parcel outlines from DataSF (City parcels, active only), fetched for the visible area.
let parcelReq = 0, selectedKeys = [];
async function loadParcels() {
  const note = $("parcelNote");
  if (map.getZoom() < PARCEL_MIN_ZOOM) { note.textContent = "Zoom in further to see parcel outlines."; setParcels({ type: "FeatureCollection", features: [] }, "parcels"); return; }
  const b = map.getBounds(), id = ++parcelReq;
  const where = `active=true AND within_box(shape, ${b.getNorth()}, ${b.getWest()}, ${b.getSouth()}, ${b.getEast()})`;
  const url = PARCELS_URL + "?$select=blklot,mapblklot,from_address_num,to_address_num,street_name,street_type,shape&$limit=5000&$where=" + encodeURIComponent(where);
  try {
    note.textContent = "Loading parcel outlines…";
    const r = await fetch(url);
    if (!r.ok) throw new Error("HTTP " + r.status);
    const fc = await r.json();
    if (id !== parcelReq) return;
    setParcels(fc, "parcels");
    note.textContent = "Click a parcel outline to see everything on it.";
  } catch (e) { note.textContent = "Parcel outlines unavailable (" + e.message + "). Dots still work."; }
}
function setParcels(fc, src) {
  if (!map.getSource(src)) return;
  map.getSource(src).setData(fc);
}
map.on("load", () => {
  const empty = { type: "FeatureCollection", features: [] };
  map.addSource("parcels", { type: "geojson", data: empty });
  map.addSource("sel", { type: "geojson", data: empty });
  map.addLayer({ id: "parcels-fill", type: "fill", source: "parcels", paint: { "fill-color": "#b8f5d0", "fill-opacity": 0.08 } });
  map.addLayer({ id: "parcels-line", type: "line", source: "parcels", paint: { "line-color": "#0b3d22", "line-width": 0.6, "line-opacity": 0.6 } });
  map.addLayer({ id: "sel-fill", type: "fill", source: "sel", paint: { "fill-color": "#b8f5d0", "fill-opacity": 0.55 } });
  map.addLayer({ id: "sel-line", type: "line", source: "sel", paint: { "line-color": "#0b0b0b", "line-width": 2.5 } });
  loadParcels();
});
let pTimer;
map.on("moveend", () => { clearTimeout(pTimer); pTimer = setTimeout(loadParcels, 300); });

map.on("click", (e) => {
  const pts = map.getLayer("pts") ? map.queryRenderedFeatures(e.point, { layers: ["pts"] }) : [];
  if (pts.length) {
    const p = pts[0].properties;
    if (p.b) go("bl-" + p.b); else go((p.k === "project" ? "prj-" : "pmt-") + p.id);
    return;
  }
  const pc = map.getLayer("parcels-fill") ? map.queryRenderedFeatures(e.point, { layers: ["parcels-fill"] }) : [];
  if (pc.length) { const p = pc[0].properties; go("bl-" + [...new Set([p.mapblklot, p.blklot].filter(Boolean))].join(",")); }
});
const popup = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 8 });
map.on("mousemove", (e) => {
  const pts = map.getLayer("pts") ? map.queryRenderedFeatures(e.point, { layers: ["pts"] }) : [];
  const pc = !pts.length && map.getLayer("parcels-fill") ? map.queryRenderedFeatures(e.point, { layers: ["parcels-fill"] }) : [];
  map.getCanvas().style.cursor = pts.length || pc.length ? "pointer" : "";
  if (pts.length) {
    const html = pts.slice(0, 6).map(({ properties: p }) =>
      `<div><b>${esc(p.a || p.n || p.id)}</b><br>${p.k === "project" ? "Project" : "Permit"} ${esc(p.id)} · ${esc(LB.STATUS[p.st] || p.st)}${p.u ? " · " + esc(p.u) + " net units" : ""}</div>`).join("<hr>") +
      (pts.length > 6 ? `<div class="muted">+${pts.length - 6} more</div>` : "");
    popup.setLngLat(e.lngLat).setHTML(html).addTo(map);
  } else if (pc.length) {
    const p = pc[0].properties;
    const addr = p.from_address_num ? `${p.from_address_num}${p.to_address_num && p.to_address_num !== p.from_address_num ? "–" + p.to_address_num : ""} ${p.street_name || ""} ${p.street_type || ""}` : "";
    popup.setLngLat(e.lngLat).setHTML(`<b>${esc(addr.trim() || "Parcel")}</b><br>Block/lot ${esc(p.blklot)}`).addTo(map);
  } else popup.remove();
});

// Outlines the parcel on the map and returns a [lon, lat] point inside it (for city-layer lookups).
async function highlightParcel(keys, fallbackPoint) {
  selectedKeys = keys;
  const src = map.getSource("sel");
  if (!keys.length) { if (src) src.setData({ type: "FeatureCollection", features: [] }); if (fallbackPoint) map.flyTo({ center: fallbackPoint, zoom: Math.max(map.getZoom(), 17) }); return fallbackPoint; }
  try {
    const list = keys.map((k) => `'${k.replace(/'/g, "''")}'`).join(",");
    const url = PARCELS_URL + "?$select=blklot,mapblklot,centroid_latitude,centroid_longitude,shape&$limit=200&$where=" + encodeURIComponent(`blklot in (${list}) OR mapblklot in (${list})`);
    const r = await fetch(url);
    const fc = await r.json();
    if (selectedKeys !== keys) return null;
    if (map.getSource("sel")) map.getSource("sel").setData(fc);
    const f0 = (fc.features || []).find((f) => f.properties.blklot === keys[keys.length - 1]) || (fc.features || [])[0];
    const inside = f0 && isFinite(parseFloat(f0.properties.centroid_longitude)) ? [parseFloat(f0.properties.centroid_longitude), parseFloat(f0.properties.centroid_latitude)] : fallbackPoint;
    if (fc.features && fc.features.length) {
      const bb = new maplibregl.LngLatBounds();
      const walk = (c) => (typeof c[0] === "number" ? bb.extend(c) : c.forEach(walk));
      fc.features.forEach((f) => walk(f.geometry.coordinates));
      const z = map.getZoom();
      if (!map.getBounds().contains(bb.getCenter()) || z < 15) map.fitBounds(bb, { padding: 80, maxZoom: 18, duration: 600 });
      return inside;
    }
  } catch (e) { console.warn("parcel outline", e); }
  if (fallbackPoint) map.flyTo({ center: fallbackPoint, zoom: Math.max(map.getZoom(), 17) });
  return fallbackPoint;
}

// ---------- city layers from SF Planning's Property Information Map (open services) ----------
const PIM_IDENTIFY = "https://sfplanninggis.org/arcgiswa/rest/services/PlanningData/MapServer/identify";
const PIM_SKIP_LAYERS = new Set(["Parcels", "Parcels - MapBlockLot", "Blocks", "Parcels Current And Retired", "Supervisor Districts 2012 to 2022"]);
const junkField = (k) => /^(objectid|shape|fid_)/i.test(k.replace(/^.*\./, "")) || /shape_(length|area)$/i.test(k);
const blank = (v) => v == null || v === "" || v === "Null" || v === " ";
const linkOrText = (v) => /^https?:\/\/\S+$/.test(String(v)) ? `<a href="${esc(v)}" target="_blank" rel="noopener">${esc(String(v).replace(/^https?:\/\/(www\.)?/, "").slice(0, 60))}</a>` : esc(v);
let lastCity = "", lastRelay = "";
// Optional relay for PIM's referrer-locked layers (permits, assessor, complaints). Off unless configured:
// set window.RELAY_URL in config.js, or open the site once with ?relay=https://<worker>/arcgis/
const RELAY = (() => {
  try {
    const q = new URLSearchParams(location.search).get("relay");
    if (q !== null) { if (q) localStorage.setItem("relay", q); else localStorage.removeItem("relay"); }
    return (q || localStorage.getItem("relay") || window.RELAY_URL || "").replace(/\/?$/, "/");
  } catch (e) { return (window.RELAY_URL || "").replace(/\/?$/, "/"); }
})().replace(/^\/$/, "");
async function loadCityLayers(pt, reqId) {
  const box = $("city");
  if (!box) return;
  if (!pt) { lastCity = ""; box.innerHTML = ""; return; }
  box.innerHTML = '<p class="loading">Loading zoning and other city layers…</p>';
  const [x, y] = pt, d = 0.002;
  const url = PIM_IDENTIFY + "?f=json&geometryType=esriGeometryPoint&sr=4326&layers=all&tolerance=0&returnGeometry=false" +
    `&geometry=${x},${y}&mapExtent=${x - d},${y - d},${x + d},${y + d}&imageDisplay=400,400,96`;
  try {
    const r = await fetch(url);
    const j = await r.json();
    if (reqId !== viewReq) return;
    if (j.error) throw new Error(j.error.message || "service error");
    lastCity = renderCity(j.results || []);
  } catch (e) {
    if (reqId !== viewReq) return;
    lastCity = `<h2 class="sec">Zoning and city layers</h2><p class="muted">Couldn't load SF Planning's map layers (${esc(e.message)}).</p>`;
  }
  const b2 = $("city"); if (b2) b2.innerHTML = lastCity;
  if (RELAY) loadRelayLayers(pt, reqId);
}
async function loadRelayLayers(pt, reqId) {
  const [x, y] = pt, d = 0.002;
  const box = () => $("relayed");
  if (box()) box().innerHTML = '<p class="loading">Loading all DBI permits, assessor record and complaints…</p>';
  const body = new URLSearchParams({ f: "json", geometry: `${x},${y}`, geometryType: "esriGeometryPoint", sr: "4326", layers: "all:29,34,68", tolerance: "0",
    mapExtent: `${x - d},${y - d},${x + d},${y + d}`, imageDisplay: "400,400,96", returnGeometry: "false", returnFieldName: "true", returnUnformattedValues: "true" });
  try {
    const r = await fetch(RELAY + "PIM_v34/MapServer/identify", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body });
    const j = await r.json();
    if (reqId !== viewReq) return;
    if (j.error) throw new Error(j.error.message || "relay error");
    lastRelay = renderRelayed(j.results || []);
  } catch (e) {
    if (reqId !== viewReq) return;
    lastRelay = `<h2 class="sec">All DBI permits, assessor and complaints</h2><p class="muted">Couldn't reach the relay (${esc(e.message)}).</p>`;
  }
  if (box()) box().innerHTML = lastRelay;
}
const ASR_LABELS = { blklot: "Block/lot", landval: "Land value", strucval: "Structure value", fixtval: "Fixtures value", othrval: "Other value",
  priorprice: "Prior sale price", priorsaledate: "Prior sale date", currprice: "Last sale price", currsaledate: "Last sale date", lotshape: "Lot shape",
  lotfrontage: "Lot frontage (ft)", lotdepth: "Lot depth (ft)", lotarea: "Lot area (sq ft)", bldgsqft: "Building area (sq ft)", yrbuilt: "Year built",
  prop_type_display: "Property type", construction_type: "Construction type" };
function renderRelayed(results) {
  const by = (n) => results.filter((r) => r.layerName === n).map((r) => r.attributes || {});
  const fdate = (v) => (typeof v === "number" ? fmtDate(v) : blank(v) ? "" : String(v));
  const money = (v) => (typeof v === "number" ? "$" + v.toLocaleString() : blank(v) ? "" : String(v));
  const tableOf = (rows, spec) => `<div class="scroll"><table><thead><tr>${spec.map(([, l]) => `<th>${esc(l)}</th>`).join("")}</tr></thead><tbody>` +
    rows.map((r) => `<tr>${spec.map(([k, , f]) => `<td>${esc(f ? f(r[k]) : blank(r[k]) ? "" : r[k])}</td>`).join("")}</tr>`).join("") + "</tbody></table></div>";
  let html = '<h2 class="sec">All DBI permits, assessor and complaints</h2>';
  // Assessor
  const asr = by("Assessor");
  const valueKeys = /val$|price$/i, dateKeys = /date$/i;
  asr.forEach((a) => {
    const ks = Object.keys(a).filter((k) => !junkField(k) && !blank(a[k]));
    const total = ["landval", "strucval", "fixtval", "othrval"].reduce((s, k) => s + (Number(a[k]) || 0), 0);
    html += `<details class="card" open><summary><span class="ct">Assessor record${a.prop_type_display ? ": " + esc(a.prop_type_display) : ""}</span>
      <span class="cs">${[a.units != null ? a.units + " units" : "", a.bldgsqft ? Number(a.bldgsqft).toLocaleString() + " sq ft building" : "", a.yrbuilt ? "built " + a.yrbuilt : "", total ? "assessed " + money(total) : ""].filter(Boolean).map(esc).join(" · ")}</span></summary>
      <div class="body"><dl class="kv">${ks.map((k) => `<dt>${esc(ASR_LABELS[k] || k.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase()))}</dt><dd>${esc(valueKeys.test(k) ? money(a[k]) : dateKeys.test(k) ? fdate(a[k]) : a[k])}</dd>`).join("")}</dl></div></details>`;
  });
  // DBI permits (layer has exact duplicate rows differing only by OBJECTID)
  const seen = new Set();
  const permits = by("DBI - Building Permits").filter((p) => { const { OBJECTID, ...rest } = p; const k = JSON.stringify(rest); if (seen.has(k)) return false; seen.add(k); return true; })
    .sort((a, b) => (b.file_date || 0) - (a.file_date || 0));
  if (permits.length) {
    const housing = lastData ? new Set(lastData.permits.keys()) : new Set();
    html += `<details class="card"><summary><span class="ct">All DBI building permits (${permits.length})</span><span class="cs">Every permit on the lot, housing-related or not. Marked ★ if it's in the housing dataset above.</span></summary><div class="body">` +
      tableOf(permits.map((p) => ({ ...p, app_no: (housing.has(String(p.app_no)) ? "★ " : "") + p.app_no })), [["app_no", "Permit"], ["file_date", "Filed", fdate], ["laststatus", "Status"], ["laststatusdate", "Status date", fdate], ["FormName", "Type"], ["description", "Description"], ["cost", "Cost", money], ["existingunits", "Existing units"], ["proposedunits", "Proposed units"], ["netunits", "Net units"], ["existinguse", "Existing use"], ["proposeduse", "Proposed use"], ["address", "Address"]]) + "</div></details>";
  }
  const comp = by("DBI Complaints").sort((a, b) => (b.LASTSTATUSDATE || 0) - (a.LASTSTATUSDATE || 0));
  if (comp.length) {
    html += `<details class="card"><summary><span class="ct">DBI complaints (${comp.length})</span></summary><div class="body">` +
      tableOf(comp, [["COMPLAINT_NUMBER", "Complaint"], ["ADDRESS", "Address"], ["LASTSTATUS", "Status"], ["LASTSTATUSDATE", "Status date", fdate]]) + "</div></details>";
  }
  if (!asr.length && !permits.length && !comp.length) html += '<p class="muted">Nothing found on this parcel.</p>';
  return html + '<p class="small muted">From SF Planning\'s Property Information Map (permit, assessor and complaint layers), via your relay.</p>';
}
function renderCity(results) {
  const groups = new Map();
  for (const r of results) {
    if (!groups.has(r.layerName)) groups.set(r.layerName, []);
    groups.get(r.layerName).push(r.attributes || {});
  }
  const first = (n) => (groups.get(n) || [])[0] || {};
  const pick = (o, ...ks) => { for (const k of ks) for (const kk of Object.keys(o)) if (kk.toLowerCase() === k.toLowerCase() && !blank(o[kk])) return o[kk]; return null; };
  // Headline chips
  const chips = [];
  const z = first("Zoning Map - Zoning Districts");
  if (pick(z, "zoning")) chips.push(`Zoning: ${pick(z, "zoning")}${pick(z, "districtname") ? " (" + String(pick(z, "districtname")).toLowerCase() + ")" : ""}`);
  const h = first("Zoning Map - Height Districts");
  if (pick(h, "height")) chips.push(`Height district: ${pick(h, "height")}`);
  (groups.get("Zoning Map - Special Use Districts") || []).forEach((s) => pick(s, "name") && chips.push("SUD: " + pick(s, "name")));
  const hr = first("Historic Resources");
  if (pick(hr, "ceqacode")) chips.push(`Historic resource status: ${pick(hr, "ceqacode")}`);
  if (pick(hr, "yearbuilt")) chips.push(`Year built: ${pick(hr, "yearbuilt")}`);
  const lot = first("Parcels Current And Retired");
  if (pick(lot, "area_sqft")) chips.push(`Lot area: ${Math.round(+pick(lot, "area_sqft")).toLocaleString()} sq ft`);
  const sb = first("SB79 Parcels");
  if (pick(sb, "Stop Tier")) chips.push(`SB 79 tier ${pick(sb, "Stop Tier")}${pick(sb, "Applicable Transit Stop") ? " (" + pick(sb, "Applicable Transit Stop") + ")" : ""}`);
  let html = `<h2 class="sec">Zoning and city layers</h2><div class="chips">${chips.map((c) => `<span class="chip">${esc(c)}</span>`).join("")}</div>`;
  // Planning records (PPTS) as one table
  const ppts = (groups.get("PPTS Records") || []).slice().sort((a, b) => (Date.parse(b.date_opened) || 0) - (Date.parse(a.date_opened) || 0));
  if (ppts.length) {
    const f = ["record_id", "record_type", "record_status", "date_opened", "date_closed", "record_name", "description"].filter((k) => ppts.some((r) => !blank(r[k])));
    html += `<details class="card"><summary><span class="ct">Planning records (${ppts.length})</span><span class="cs">Every Planning Department record on this parcel, including ones not in the housing dataset</span></summary><div class="body"><div class="scroll"><table><thead><tr>${f.map((k) => `<th>${esc(LB.label(k))}</th>`).join("")}</tr></thead><tbody>` +
      ppts.map((r) => `<tr>${f.map((k) => `<td>${blank(r[k]) ? "" : esc(r[k])}</td>`).join("")}</tr>`).join("") + "</tbody></table></div></div></details>";
  }
  for (const [name, rows] of groups) {
    if (name === "PPTS Records" || PIM_SKIP_LAYERS.has(name)) continue;
    const body = rows.map((r) => {
      const ks = Object.keys(r).filter((k) => !junkField(k) && !blank(r[k]));
      return '<dl class="kv">' + ks.map((k) => `<dt>${esc(k.replace(/^.*\./, "").replace(/_/g, " "))}</dt><dd>${linkOrText(r[k])}</dd>`).join("") + "</dl>";
    }).join("<hr>");
    html += `<details class="card"><summary><span class="ct">${esc(name)}${rows.length > 1 ? " (" + rows.length + ")" : ""}</span></summary><div class="body">${body}</div></details>`;
  }
  return html + '<p class="small muted">From SF Planning\'s Property Information Map layers, looked up at the parcel\'s center.</p>';
}

// ---------- parcel data ----------
const nonPermitCols = (t) => cols(t, (f) => !f.startsWith("permit."));
async function fetchParcel({ blocklots = [], projectIds = [], permitIds = [] }) {
  const [prA, prB, pmA, pmB, pa1, pa2, pa3] = await Promise.all([
    queryIn("project", "original_block_lot", blocklots),
    queryIn("project", "project_id", projectIds),
    queryIn("permit", "original_block_lot", blocklots),
    queryIn("permit", "permit_id", permitIds),
    queryIn("permit_address", "original_block_lot", blocklots),
    queryIn("permit_address", "current_block_lot", blocklots),
    queryIn("permit_address", "map_block_lot", blocklots),
  ]);
  const projects = new Map(), permits = new Map();
  [...prA, ...prB].forEach((r) => projects.set(r.project_id, r));
  [...pmA, ...pmB].forEach((r) => permits.set(r.permit_id, r));
  const addrRows = new Map();
  [...pa1, ...pa2, ...pa3].forEach((r) => addrRows.set(r.id, r));
  const addresses = [...addrRows.values()];
  const onLot = new Set([...projects.keys(), ...permits.keys(), ...addresses.map((a) => a.permit_id)]);

  // Links between projects and permits (also pulls in linked records on other lots).
  const [lk1, lk2] = await Promise.all([
    queryIn("project_permit", "project_id", [...projects.keys()]),
    queryIn("project_permit", "permit_id", [...new Set([...permits.keys(), ...addresses.map((a) => a.permit_id)])]),
  ]);
  const links = new Map();
  [...lk1, ...lk2].forEach((l) => links.set(l.project_id + "|" + l.permit_id, l));
  const wantPermits = new Set(addresses.map((a) => a.permit_id));
  const wantProjects = new Set();
  for (const l of links.values()) { wantPermits.add(l.permit_id); wantProjects.add(l.project_id); }
  for (const p of permits.values()) if (p.project_id) wantProjects.add(p.project_id);
  const [morePm, morePr] = await Promise.all([
    queryIn("permit", "permit_id", [...wantPermits].filter((id) => !permits.has(id))),
    queryIn("project", "project_id", [...wantProjects].filter((id) => !projects.has(id))),
  ]);
  morePm.forEach((r) => permits.set(r.permit_id, r));
  morePr.forEach((r) => projects.set(r.project_id, r));

  const pIds = [...permits.keys()], jIds = [...projects.keys()], all = [...pIds, ...jIds];
  const [insp, tco, tcoM, comp, bmr, chg, geo, pipe, wl, mmlA, mmlB] = await Promise.all([
    queryIn("inspection", "permit_id", pIds),
    queryIn("tco", "permit_id", pIds),
    queryIn("tco_manual", "permit_id", pIds),
    queryIn("completes_view", "permit_id", pIds, nonPermitCols("completes_view")),
    queryIn("bmr_year", "permit_id", pIds, nonPermitCols("bmr_year")),
    queryIn("track_change", "record_id", all),
    queryIn("wkt", "record_id", all),
    queryIn("pipeline", "record_id", all),
    queryIn("permit_whitelist", "permit_id", pIds),
    queryIn("major_multiphase_lookup", "project_id", jIds),
    queryIn("major_multiphase_lookup", "permit_id", pIds),
  ]);
  const mmNames = new Set([...mmlA, ...mmlB].map((r) => r.name));
  for (const r of [...projects.values(), ...permits.values()]) if (r.major_multiphase_project) mmNames.add(r.major_multiphase_project);
  const mm = await queryIn("major_multiphase", "name", [...mmNames]);
  const by = (rows, k) => { const m = new Map(); rows.forEach((r) => { const v = r[k]; if (!m.has(v)) m.set(v, []); m.get(v).push(r); }); return m; };
  return { blocklots, projects, permits, addresses, links: [...links.values()], onLot,
    insp: by(insp, "permit_id"), tco: by([...tco, ...tcoM.map((r) => ({ ...r, _manual: true }))], "permit_id"), comp: by(comp, "permit_id"), bmr: by(bmr, "permit_id"),
    chg: by(chg, "record_id"), geo: by(geo, "record_id"), pipe: by(pipe, "record_id"), wl: by(wl, "permit_id"), mm };
}

// ---------- parcel view ----------
let lastData = null, lastTitle = "";
function renderParcel(d, title) {
  lastData = d; lastTitle = title;
  const projects = [...d.projects.values()], permits = [...d.permits.values()];
  const recDate = (r) => dateMs(r.current_status_date) || dateMs(r.file_date_planning) || dateMs(r.filed_date) || 0;
  projects.sort((a, b) => recDate(b) - recDate(a));
  permits.sort((a, b) => recDate(b) - recDate(a));

  // Addresses on the lot
  const addrs = new Set();
  d.addresses.forEach((a) => a.address && addrs.add(a.address));
  projects.forEach((p) => d.onLot.has(p.project_id) && p.address && d.blocklots.includes(p.original_block_lot) && addrs.add(p.address));
  if (!addrs.size) permits.forEach((p) => p.address && addrs.add(p.address));
  if (!addrs.size) projects.forEach((p) => p.address && addrs.add(p.address));
  const addrList = [...addrs].sort((a, b) => (parseInt(a) || 0) - (parseInt(b) || 0));

  // Geography from the first geocoded record
  const g = [...d.geo.values()].flat()[0] || {};
  const geoChips = [["neighborhood", "Neighborhood"], ["supervisor_district", "Supervisor district"], ["zoning_district", "Zoning"], ["height_district", "Height district"], ["ipic_plan_area", "Plan area"], ["planning_district", "Planning district"], ["redevelopment_area", "Redevelopment area"], ["max_height", "Max height"]]
    .filter(([f]) => g[f] != null && g[f] !== "").map(([f, l]) => `<span class="chip">${esc(l)}: ${esc(g[f])}</span>`);
  if (g.well_resourced_neighborhood) geoChips.push('<span class="chip on">Well-resourced neighborhood</span>');
  if (g.priority_equity_area) geoChips.push('<span class="chip on">Priority equity area</span>');

  // Stats
  const sum = (arr, f) => arr.reduce((s, r) => s + (Number(r[f]) || 0), 0);
  const allComp = [...d.comp.values()].flat();
  const completedNet = sum(allComp, "net_units");
  const pipeRows = [...d.pipe.values()].flat();
  const pipeNet = sum(pipeRows.filter((r) => r.record_type === "project"), "total_pipeline_net") + sum(pipeRows.filter((r) => r.record_type === "permit"), "total_pipeline_net");
  const dates = [];
  projects.forEach((p) => ["file_date_planning", "entitled_date_planning", "current_status_date"].forEach((f) => dateMs(p[f]) && dates.push(dateMs(p[f]))));
  permits.forEach((p) => ["filed_date", "issued_date", "completed_date", "current_status_date", "inspection_date_latest"].forEach((f) => dateMs(p[f]) && dates.push(dateMs(p[f]))));
  const latest = dates.length ? Math.max(...dates) : null;
  const stats = [
    [projects.length, "Planning projects"], [permits.length, "Building permits"],
    [completedNet, "Net units completed", true], [pipeNet, "Net units in pipeline"],
    [latest ? fmtDate(latest) : "None", "Latest activity"],
  ];

  // Combined timeline of key events
  const ev = [];
  const push = (ms, kind, text, status) => ms && ev.push({ ms, kind, text, s: LB.stage(status) });
  projects.forEach((p) => {
    const n = `Project ${p.project_id}`;
    push(dateMs(p.file_date_planning), "plan", `${n}: Planning application filed`, "pl_filed");
    push(dateMs(p.accepted_date_planning), "plan", `${n}: application accepted`, "pl_accepted");
    push(dateMs(p.entitled_date_planning), "plan", `${n}: approved (entitled)`, "pl_entitled");
    push(dateMs(p.modification_approved_date_planning), "plan", `${n}: modification approved`, "pl_entitled");
    push(dateMs(p.cancelled_date_planning), "dead", `${n}: cancelled`, "pl_cancelled");
    push(dateMs(p.withdrawn_date_planning), "dead", `${n}: withdrawn`, "pl_withdrawn");
    push(dateMs(p.disapproved_date_planning), "dead", `${n}: disapproved`, "pl_disapproved");
  });
  permits.forEach((p) => {
    const n = `Permit ${p.permit_id}`;
    push(dateMs(p.filed_date), "permit", `${n}: filed`, "Filed");
    push(dateMs(p.approved_date), "permit", `${n}: approved`, "Approved");
    push(dateMs(p.issued_date), "build", `${n}: issued`, "Issued");
    push(dateMs(p.first_construction_doc_date), "build", `${n}: first construction document`, "Issued");
    push(dateMs(p.cfc_date), "done", `${n}: certificate of final completion`, "Complete");
    push(dateMs(p.completed_date), "done", `${n}: completed`, "Complete");
    (d.tco.get(p.permit_id) || []).forEach((t) => push(dateMs(t.issued_date), "done", `${n}: ${t.document_type || "Certificate"}${t.units_certified != null ? ", " + t.units_certified + " units certified" : ""}`, "Complete"));
  });
  ev.sort((a, b) => b.ms - a.ms);
  // drop exact duplicates
  const seen = new Set(); const evU = ev.filter((e) => { const k = e.ms + e.text; if (seen.has(k)) return false; seen.add(k); return true; });

  const linkedPermits = (pid) => d.links.filter((l) => l.project_id === pid).map((l) => l.permit_id);
  const linkedProjects = (pmid) => [...new Set([...d.links.filter((l) => l.permit_id === pmid).map((l) => l.project_id), ...(d.permits.get(pmid)?.project_id ? [d.permits.get(pmid).project_id] : [])])];
  const jump = (kind, id) => `<button class="linkbtn" data-jump="${kind}-${esc(id)}">${esc(id)}</button>`;
  const offLot = (r) => d.blocklots.length && r.original_block_lot && !d.blocklots.includes(r.original_block_lot) ? ` · on lot ${esc(r.original_block_lot)}` : "";

  const projCard = (p) => {
    const units = p.net_units_planning_dbi ?? p.net_units_planning;
    const lp = linkedPermits(p.project_id);
    const extra = [
      table("track_change", d.chg.get(p.project_id) || [], ["timestamp", "column", "from_value", "to_value", "notes"], "Manual data corrections"),
      table("pipeline", d.pipe.get(p.project_id) || [], null, "Pipeline figures"),
      table("wkt", (d.geo.get(p.project_id) || []).map(({ wkt, ...r }) => r), null, "Geography"),
    ].join("");
    return `<details class="card" id="c-prj-${esc(p.project_id)}"><summary><span class="ct">${esc(p.project_name || p.address || p.project_id)}</span>${badge(p.current_status)}
      <span class="cs">Project ${esc(p.project_id)}${p.file_date_planning ? " · filed " + esc(fmtDate(p.file_date_planning)) : ""}${units ? " · " + esc(units) + " net units" : ""}${offLot(p)}</span></summary>
      <div class="body">${lp.length ? `<p class="small">Linked permits: ${lp.map((id) => jump("pmt", id)).join(", ")}</p>` : ""}${sections("project", p, LB.PROJECT_SECTIONS)}${extra}</div></details>`;
  };
  const permitCard = (p) => {
    const lj = linkedProjects(p.permit_id);
    const wl = d.wl.get(p.permit_id) || [];
    const extra = [
      table("inspection", (d.insp.get(p.permit_id) || []).sort((a, b) => (b.scheduled_date || 0) - (a.scheduled_date || 0)), ["scheduled_date", "inspection_description", "inspection_result"], "Inspections"),
      table("tco", d.tco.get(p.permit_id) || [], ["issued_date", "document_type", "units_certified", "address", "exclude"], "Occupancy certificates"),
      table("completes_view", d.comp.get(p.permit_id) || [], null, "Completion records"),
      table("bmr_year", d.bmr.get(p.permit_id) || [], null, "BMR reporting"),
      table("track_change", d.chg.get(p.permit_id) || [], ["timestamp", "column", "from_value", "to_value", "notes"], "Manual data corrections"),
      wl.length ? table("permit_whitelist", wl, ["notes"], "Analyst notes") : "",
      table("pipeline", d.pipe.get(p.permit_id) || [], null, "Pipeline figures"),
      table("permit_address", d.addresses.filter((a) => a.permit_id === p.permit_id), ["address_with_unit", "original_block_lot", "current_block_lot", "map_block_lot", "avs_address_id", "active"], "Address records"),
    ].join("");
    return `<details class="card" id="c-pmt-${esc(p.permit_id)}"><summary><span class="ct">${esc(p.address || p.permit_id)}</span>${badge(p.current_status)}
      <span class="cs">Permit ${esc(p.permit_id)}${p.filed_date ? " · filed " + esc(fmtDate(p.filed_date)) : ""}${p.net_units ? " · " + esc(p.net_units) + " net units" : ""}${offLot(p)}</span>
      ${p.description ? `<span class="cs">${esc(String(p.description).slice(0, 160))}${String(p.description).length > 160 ? "…" : ""}</span>` : ""}</summary>
      <div class="body">${lj.length ? `<p class="small">Linked projects: ${lj.map((id) => jump("prj", id)).join(", ")}</p>` : ""}${sections("permit", p, LB.PERMIT_SECTIONS)}${extra}</div></details>`;
  };

  const mmHtml = d.mm.length ? `<h2 class="sec">Major multi-phase project</h2>` + d.mm.map((m) => `<details class="card"><summary><span class="ct">${esc(m.name)}</span><span class="cs">${esc(m.prx_id || "")}</span></summary><div class="body">${kv("major_multiphase", m, Object.keys(m))}</div></details>`).join("") : "";

  $("detail").innerHTML = `
    <p class="muted small">${d.blocklots.length ? "Parcel · block/lot " + esc(d.blocklots.join(", ")) : "Record"}</p>
    <h2 class="ptitle">${esc(title || addrList[0] || "Parcel")}</h2>
    ${addrList.length > 1 ? `<p class="small muted">Also: ${addrList.slice(0, 12).map(esc).join(" · ")}${addrList.length > 12 ? ` · +${addrList.length - 12} more` : ""}</p>` : ""}
    <div class="chips">${geoChips.join("")}</div>
    <div class="stats">${stats.map(([n, l, hl]) => `<div class="stat${hl ? " hl" : ""}"><span class="n">${esc(typeof n === "number" ? n.toLocaleString() : n)}</span><span class="l">${esc(l)}</span></div>`).join("")}</div>
    <div class="toolbar"><label class="chk"><input type="checkbox" id="showEmpty" ${showEmpty ? "checked" : ""}> Show empty and "No" fields</label>
      <button class="ghost" id="expandAll" type="button">Expand all</button></div>
    <div id="city">${lastCity}</div>
    <div id="relayed">${lastRelay}</div>
    ${!projects.length && !permits.length ? `<p>No Planning projects or housing permits are recorded on this parcel in the Housing Data System.</p>` : ""}
    ${evU.length ? `<h2 class="sec">Timeline</h2><ul class="tl">${evU.slice(0, 40).map((e) => `<li><span class="d">${esc(fmtDate(e.ms))}</span><span class="dot" style="background:${STAGE_COLORS[e.s]}"></span><span>${esc(e.text)}</span></li>`).join("")}</ul>${evU.length > 40 ? `<p class="small muted">Showing the latest 40 of ${evU.length} events.</p>` : ""}` : ""}
    ${projects.length ? `<h2 class="sec">Planning projects (${projects.length})</h2>` + projects.map(projCard).join("") : ""}
    ${permits.length ? `<h2 class="sec">Building permits (${permits.length})</h2>` + permits.map(permitCard).join("") : ""}
    ${mmHtml}
    <p class="small muted" style="margin-top:24px">Source: SF Planning and DBI Housing Data System (public Power BI dataset), read live. Parcel outlines: DataSF "Parcels – Active and Retired".</p>`;
  $("side").scrollTop = 0;
}
$("detail").addEventListener("change", (e) => { if (e.target.id === "showEmpty") { showEmpty = e.target.checked; const open = [...document.querySelectorAll("details[open]")].map((x) => x.id).filter(Boolean); renderParcel(lastData, lastTitle); open.forEach((id) => { const el = document.getElementById(id); if (el) el.open = true; }); } });
$("detail").addEventListener("click", (e) => {
  const j = e.target.closest("[data-jump]");
  if (j) {
    e.preventDefault();
    const el = document.getElementById("c-" + j.dataset.jump);
    if (el) { el.open = true; el.scrollIntoView({ behavior: "smooth", block: "start" }); }
    else go(j.dataset.jump);
  }
  if (e.target.id === "expandAll") { const all = document.querySelectorAll("#detail details.card"); const openAll = [...all].some((x) => !x.open); all.forEach((x) => (x.open = openAll)); e.target.textContent = openAll ? "Collapse all" : "Expand all"; }
});

let viewReq = 0;
async function openView(spec, title) {
  const id = ++viewReq;
  $("results").hidden = true;
  $("detail").innerHTML = `<p class="loading">Loading everything recorded for ${esc(title || "this parcel")}…</p>`;
  try {
    const d = await fetchParcel(spec);
    if (id !== viewReq) return;
    // A record view with a block/lot widens to the whole parcel.
    renderParcel(d, title);
    const firstWithLoc = [...d.projects.values(), ...d.permits.values()].find((r) => isFinite(parseFloat(r.lat_representative)) && isFinite(parseFloat(r.lon_representative)));
    const pt = firstWithLoc ? [parseFloat(firstWithLoc.lon_representative), parseFloat(firstWithLoc.lat_representative)] : null;
    lastCity = ""; lastRelay = "";
    const inside = await highlightParcel(spec.blocklots || [], pt);
    if (id === viewReq) loadCityLayers(inside, id);
  } catch (e) {
    if (id !== viewReq) return;
    $("detail").innerHTML = `<p class="err">Couldn't load this parcel: ${esc(e.message)}. The city's data service may be busy; try again in a moment.</p>`;
  }
}

// ---------- routing ----------
let pendingTitle = null; // address the person searched for, used as the parcel view's title
function go(h) { if (location.hash === "#" + h) route(); else location.hash = h; }
async function route() {
  const h = decodeURIComponent(location.hash.slice(1));
  if (h.startsWith("bl-")) {
    // May be a comma list: a condo's "map" block/lot plus the unit's own block/lot.
    const t = pendingTitle; pendingTitle = null;
    openView({ blocklots: h.slice(3).split(",").filter(Boolean) }, t);
  } else if (h.startsWith("prj-") || h.startsWith("pmt-")) {
    const id = h.slice(4), isPrj = h.startsWith("prj-");
    $("detail").innerHTML = `<p class="loading">Looking up ${esc(id)}…</p>`;
    try {
      const rows = await query(isPrj ? "project" : "permit", [isPrj ? "project_id" : "permit_id", "original_block_lot", "address"], [F.in(isPrj ? "project_id" : "permit_id", [id])]);
      const bl = rows[0] && rows[0].original_block_lot;
      if (bl) { history.replaceState(null, "", "#bl-" + bl); openView({ blocklots: [bl], [isPrj ? "projectIds" : "permitIds"]: [id] }, null); }
      else openView({ [isPrj ? "projectIds" : "permitIds"]: [id] }, rows[0] ? rows[0].address || id : id);
    } catch (e) { $("detail").innerHTML = `<p class="err">${esc(e.message)}</p>`; }
  }
}
window.addEventListener("hashchange", route);
$("home").addEventListener("click", (e) => { e.preventDefault(); history.replaceState(null, "", location.pathname); location.reload(); });

// ---------- search ----------
const SUFFIX = /\b(STREET|ST|AVENUE|AVE|AV|BOULEVARD|BLVD|ROAD|RD|DRIVE|DR|LANE|LN|COURT|CT|PLACE|PL|TERRACE|TER|WAY|WY|ALLEY|AL|HIGHWAY|HWY|HY|CIRCLE|CIR|PLAZA|PLZ|SQUARE|SQ)\.?$/;
function parseAddr(q) {
  let s = q.toUpperCase().replace(/,.*$/, "").replace(/\s+(SAN FRANCISCO|SF|CA)\b.*$/, "").replace(/[.#]/g, " ").replace(/\s+/g, " ").trim();
  s = s.replace(/\s+(APT|UNIT|STE|SUITE)\s+\S+$/, "");
  s = s.replace(SUFFIX, "").trim();
  const m = s.match(/^(\d+)[A-Z]?\s+(.+)$/);
  return m ? { num: m[1], street: m[2], text: m[1] + " " + m[2] } : { num: null, street: s, text: s };
}
async function search(q) {
  q = q.trim();
  if (!q) return;
  const box = $("results");
  box.hidden = false;
  box.innerHTML = `<p class="loading">Searching…</p>`;
  const up = q.toUpperCase().replace(/\s+/g, "");
  // Block/lot like 3786022, 3786/022, 5992A071
  const bl = up.match(/^(\d{4}[A-Z]?)[\/\-]?(\d{3}[A-Z]?)$/);
  if (bl) { box.hidden = true; go("bl-" + bl[1] + bl[2]); return; }
  try {
    const out = [];
    const tasks = [];
    if (/^\d{4}[-.]\d{3,}/.test(up)) tasks.push(query("project", ["project_id", "project_name", "address", "original_block_lot", "current_status"], [F.startsWith("project_id", q.trim().toUpperCase())], { limit: 20 }).then((r) => r.forEach((x) => out.push({ kind: "prj", id: x.project_id, bl: x.original_block_lot, title: x.project_name || x.address, sub: `Project ${x.project_id} · ${LB.STATUS[x.current_status] || x.current_status || ""}` }))));
    if (/^[0-9A-Z]{6,13}$/.test(up) && /\d{6}/.test(up)) tasks.push(query("permit", ["permit_id", "address", "original_block_lot", "current_status"], [F.startsWith("permit_id", up)], { limit: 20 }).then((r) => r.forEach((x) => out.push({ kind: "pmt", id: x.permit_id, bl: x.original_block_lot, title: x.address, sub: `Permit ${x.permit_id} · ${x.current_status || ""}` }))));
    const a = parseAddr(q);
    if (a.street && a.street.length >= 2) {
      tasks.push(query("permit_address", ["address", "original_block_lot", "current_block_lot"], [F.contains("address", a.text)], { limit: 300 }).then((r) => r.forEach((x) => out.push({ kind: "bl", id: x.current_block_lot || x.original_block_lot, title: x.address, sub: "Block/lot " + (x.current_block_lot || x.original_block_lot), addr: x.address }))));
      tasks.push(query("project", ["project_id", "address", "project_name", "original_block_lot"], [F.contains("address", a.text)], { limit: 100 }).then((r) => r.forEach((x) => out.push({ kind: x.original_block_lot ? "bl" : "prj", id: x.original_block_lot || x.project_id, title: x.address, sub: x.original_block_lot ? "Block/lot " + x.original_block_lot : "Project " + x.project_id, addr: x.address }))));
      if (!a.num) tasks.push(query("project", ["project_id", "project_name", "address", "original_block_lot", "current_status"], [F.contains("project_name", q)], { limit: 50 }).then((r) => r.forEach((x) => out.push({ kind: "prj", id: x.project_id, bl: x.original_block_lot, title: x.project_name, sub: `${x.address || ""} · Project ${x.project_id}` }))));
    }
    await Promise.all(tasks);
    // Filter address hits to an exact house number when one was typed.
    let res = out.filter((r) => !r.addr || !a.num || r.addr.toUpperCase().startsWith(a.num + " ") || new RegExp("^" + a.num + "[A-Z]?\\s").test(r.addr.toUpperCase()));
    // One result per address: condo buildings have many block/lots at the same address, opened together.
    const byAddr = new Map(), other = [], seen = new Set();
    for (const r of res) {
      if (!r.id) continue;
      if (r.kind === "bl") {
        const k = String(r.title || "").toUpperCase().replace(/\s+/g, " ").trim();
        if (!byAddr.has(k)) byAddr.set(k, { ...r, lots: new Set() });
        byAddr.get(k).lots.add(r.id);
      } else if (!seen.has(r.kind + r.id)) { seen.add(r.kind + r.id); other.push(r); }
    }
    res = [...byAddr.values()].map((r) => { const lots = [...r.lots]; return { ...r, id: lots.join(","), sub: (lots.length > 1 ? "Block/lots " : "Block/lot ") + lots.slice(0, 6).join(", ") + (lots.length > 6 ? ` +${lots.length - 6} more` : "") }; }).concat(other);
    // Fallback: DataSF parcels by address (shows parcels with no records too)
    if (!res.length && a.num) {
      try {
        const where = `active=true AND street_name='${a.street.replace(/'/g, "''")}' AND from_address_num::number <= ${+a.num} AND to_address_num::number >= ${+a.num}`;
        const r = await fetch(PARCELS_URL.replace(".geojson", ".json") + "?$select=blklot,from_address_num,to_address_num,street_name,street_type&$limit=20&$where=" + encodeURIComponent(where));
        if (r.ok) (await r.json()).forEach((x) => res.push({ kind: "bl", id: x.blklot, title: `${x.from_address_num}${x.to_address_num !== x.from_address_num ? "–" + x.to_address_num : ""} ${x.street_name} ${x.street_type || ""}`, sub: "Block/lot " + x.blklot + " · from City parcel records" }));
      } catch (e) { console.warn(e); }
    }
    const num = (t) => parseInt(String(t || "").match(/^\d+/)?.[0] || "1e9");
    res.sort((x, y) => String(x.title || "").replace(/^[\d\s-]+/, "").localeCompare(String(y.title || "").replace(/^[\d\s-]+/, "")) || num(x.title) - num(y.title));
    if (res.length === 1) { box.hidden = true; if (res[0].kind === "bl") pendingTitle = res[0].title; go((res[0].kind === "bl" ? "bl-" : res[0].kind + "-") + res[0].id); return; }
    box.innerHTML = res.length
      ? `<h3>${res.length} match${res.length > 1 ? "es" : ""}</h3>` + res.slice(0, 60).map((r) => `<button class="result" data-go="${r.kind === "bl" ? "bl-" : r.kind + "-"}${esc(r.id)}"><b>${esc(r.title || r.id)}</b><br><span class="muted small">${esc(r.sub)}</span></button>`).join("")
      : `<p>No matches for “${esc(q)}”. Try just the number and street name, like “2 Geneva”.</p>`;
  } catch (e) { box.innerHTML = `<p class="err">Search failed: ${esc(e.message)}</p>`; }
}
$("searchForm").addEventListener("submit", (e) => { e.preventDefault(); search($("q").value); });
$("results").addEventListener("click", (e) => { const b = e.target.closest("[data-go]"); if (b) { if (b.dataset.go.startsWith("bl-")) pendingTitle = b.querySelector("b")?.textContent || null; go(b.dataset.go); } });

loadPoints().catch((e) => { $("loadNote").innerHTML = `<span class="err">Couldn't load map points: ${esc(e.message)}</span>`; });
if (location.hash.length > 1) route();
if (innerWidth < 800) $("legend").open = false;
}
