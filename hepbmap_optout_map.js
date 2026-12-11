"use strict";
/* HepBMap A&E dashboard map: reuses app.js MSOA data, independent Leaflet instance. */
(() => {
  const el = id => document.getElementById(id);
  const post = value => String(value || "").toUpperCase().replace(/\s+/g, "");
  const valid = s => s && s.latitude != null && s.longitude != null && Number.isFinite(+s.latitude) && Number.isFinite(+s.longitude);
  let map, msoaLayer, coverageLayer, yesLayer, otherLayer, starting = false, ready = false;
  let coverageRequest = 0;
  let countText = "";
  const coverageCache = new Map();
  const status = message => { if (el("optout-map-status")) el("optout-map-status").textContent = message; };
  async function json(path) {
    const response = await fetch(path, {cache:"no-cache"});
    if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
    return response.json();
  }
  function addControls() {
    const parent = el("optout-map-controls");
    if (!parent || el("optout-time")) return;
    if (!el("optout-map-status")) {
      const message = document.createElement("p");
      message.id = "optout-map-status"; message.className = "help-text";
      message.setAttribute("aria-live", "polite");
      parent.insertAdjacentElement("afterend", message);
    }
    const wrap = document.createElement("div");
    wrap.style.cssText = "display:flex;flex-wrap:wrap;gap:12px;align-items:center;width:100%;";
    wrap.innerHTML = '<label>Driving time <select id="optout-time"><option value="15">15 minutes</option><option value="30" selected>30 minutes</option><option value="45">45 minutes</option><option value="60">60 minutes</option></select></label><label>Coverage <select id="optout-mode"><option value="covered">Within driving time</option><option value="uncovered">Outside driving time</option></select></label><label><input type="checkbox" id="optout-msoa-toggle" checked> MSOA CHB prevalence</label><label>MSOA opacity <input type="range" id="optout-msoa-opacity" min="0" max="0.9" step="0.05" value="0.55"></label>';
    parent.append(wrap);
    for (const id of ["optout-time", "optout-mode"]) el(id).addEventListener("change", updateCoverage);
    for (const id of ["optout-msoa-toggle", "optout-msoa-opacity"]) el(id).addEventListener("input", updateMsoa);
    for (const id of ["show-optout-sites", "show-nonoptout-sites", "show-optout-30min"]) el(id)?.addEventListener("change", applyLayers);
    const otherLabel = el("show-nonoptout-sites")?.closest("label");
    if (otherLabel) { const text = [...otherLabel.childNodes].find(n => n.nodeType === Node.TEXT_NODE); if (text) text.textContent = " A&E departments not recorded as participating"; }
    const label = el("show-optout-30min")?.closest("label");
    if (label) { const text = [...label.childNodes].find(n => n.nodeType === Node.TEXT_NODE); if (text) text.textContent = " Driving-time coverage"; }
  }
  function show(layer, enabled) {
    if (!layer || !map) return;
    if (enabled && !map.hasLayer(layer)) layer.addTo(map);
    if (!enabled && map.hasLayer(layer)) map.removeLayer(layer);
  }
  function applyLayers() {
    show(msoaLayer, !!el("optout-msoa-toggle")?.checked);
    show(coverageLayer, !!el("show-optout-30min")?.checked);
    show(yesLayer, !!el("show-optout-sites")?.checked);
    show(otherLayer, !!el("show-nonoptout-sites")?.checked);
  }
  function updateMsoa() {
    if (msoaLayer) msoaLayer.setStyle({fillOpacity:+el("optout-msoa-opacity").value});
    applyLayers();
  }
  function buildMsoas() {
    if (!state.geojson?.features || !state.recordsByMsoa?.size || !state.prevalenceByCountry?.size) throw new Error("MSOA data not ready");
    // Use ALL modelled country categories, independent of selections on the Interactive Map tab.
    const values = new Map();
    for (const [code, records] of state.recordsByMsoa) {
      let population = 0, cases = 0;
      for (const record of records) {
        const n = Number(record.population) || 0;
        population += n;
        cases += n * (state.prevalenceByCountry.get(record.country) || 0) / 100;
      }
      values.set(code, {population, cases, rate:population > 0 ? 1000 * cases / population : null});
    }
    const finite = [...values.values()].map(v=>v.rate).filter(Number.isFinite);
    if (!finite.length) throw new Error("No valid MSOA prevalence values");
    const min = Math.min(...finite), max = Math.max(...finite);
    // Same reversed Magma palette and seven-class continuous classification as app.js.
    const palette = ["#fcfdbf","#feb078","#f1605d","#b73779","#721f81","#2c115f","#000004"];
    const colour = rate => !Number.isFinite(rate) ? "#cccccc" : palette[Math.min(6,Math.floor(7 * (max === min ? 1 : Math.max(0,Math.min(1,(rate-min)/(max-min))))))];
    msoaLayer = L.geoJSON(state.geojson, {
      pane:"msoaPane", smoothFactor:1.5,
      style: feature => {
        const row = values.get(String(feature.properties?.msoa21_code));
        return {fillColor:colour(row?.rate),fillOpacity:+el("optout-msoa-opacity").value,color:"#ffffff",weight:0.1,opacity:1};
      },
      onEachFeature: (feature, layer) => {
        const code = String(feature.properties?.msoa21_code);
        const row = values.get(code);
        const name = state.msoaByCode.get(code)?.msoa21_name || code;
        const popup = document.createElement("div");
        const strong = document.createElement("strong"); strong.textContent = name;
        const detail = document.createElement("p");
        detail.textContent = row ? `CHB cases per 1,000 included residents: ${row.rate == null ? "N/A" : row.rate.toFixed(2)} | Expected cases: ${row.cases.toFixed(1)} | Included population: ${row.population.toLocaleString("en-GB")}` : "No modelled data";
        popup.append(strong,detail); layer.bindPopup(popup);
      }
    });
    const legend = L.control({position:"bottomright"});
    legend.onAdd = () => {
      const div = L.DomUtil.create("div", "leaflet-control leaflet-bar");
      div.style.cssText = "background:white;padding:8px;border-radius:5px;font-size:12px;max-width:200px;";
      const title = document.createElement("strong"); title.textContent = "CHB cases per 1,000 included residents";
      const bar = document.createElement("div"); bar.style.cssText = `height:12px;margin:5px 0;background:linear-gradient(to right,${palette.join(",")});`;
      const range = document.createElement("div"); range.textContent = `${min.toFixed(1)} to ${max.toFixed(1)}`;
      div.append(title,bar,range); L.DomEvent.disableClickPropagation(div); return div;
    };
    legend.addTo(map);
  }
  function makeMarker(site, participating) {
    const marker = L.circleMarker([+site.latitude,+site.longitude],{pane:"hospitalPane",radius:4,color:"#fff",weight:1,fillColor:participating?"#16a34a":"#dc2626",fillOpacity:.95});
    const popup = document.createElement("div");
    const heading = document.createElement("strong"); heading.textContent = site.name || "A&E department";
    const text = document.createElement("p"); text.textContent = `${site.postcode || ""} | ${participating ? "Reported opt-out BBV testing (7 Dec 2026)" : "Not recorded in participating register (7 Dec 2026)"}`;
    popup.append(heading,text); marker.bindPopup(popup); return marker;
  }
  async function loadHospitals() {
    const [all, testing] = await Promise.all([json("data/ae_departments_geocoded.json"),json("ae_hbv_optout_sites.json")]);
    if (!Array.isArray(all) || !Array.isArray(testing)) throw new Error("Invalid hospital dataset");
    const participating = new Set(testing.map(s=>post(s.postcode)).filter(Boolean));
    const known = new Set(all.map(s=>post(s.postcode)).filter(Boolean));
    yesLayer = L.layerGroup(); otherLayer = L.layerGroup();
    for (const site of all) if (valid(site)) makeMarker(site,participating.has(post(site.postcode))).addTo(participating.has(post(site.postcode))?yesLayer:otherLayer);
    for (const site of testing) if (valid(site) && !known.has(post(site.postcode))) makeMarker(site,true).addTo(yesLayer);
    countText = `${yesLayer.getLayers().length} reported participating sites; ${otherLayer.getLayers().length} other listed A&E sites.`;
    applyLayers();
  }
  async function updateCoverage() {
    if (!map) return;
    const time = +el("optout-time").value, mode = el("optout-mode").value;
    const key = `${mode}_${time}`;
    const requestId = ++coverageRequest;
    status(`${countText} Loading ${time}-minute ${mode} coverage...`);
    try {
      let geo = coverageCache.get(key);
      if (!geo) {
        geo = await json(`data/ae_coverage/ae_bbv_coverage/${key}min.geojson`);
        if (geo.type !== "FeatureCollection" || !Array.isArray(geo.features) || geo.features.length !== 1) throw new Error("Invalid coverage GeoJSON");
        const meta = geo.features[0].properties || {};
        if (+meta.threshold_minutes !== time || meta.coverage_type !== mode || +meta.hospital_count !== 89 || meta.routing_engine !== "Valhalla") throw new Error("Coverage metadata mismatch");
        coverageCache.set(key,geo);
      }
      if (requestId !== coverageRequest) return;
      if (coverageLayer) map.removeLayer(coverageLayer);
      const color = mode === "covered" ? "#2563eb" : "#dc2626";
      coverageLayer = L.geoJSON(geo,{pane:"coveragePane",interactive:false,style:{color,fillColor:color,weight:1.2,fillOpacity:.24}});
      applyLayers();
      status(`${countText} ${time}-minute ${mode} driving-time area loaded. Modelled, not live traffic.`);
    } catch (error) { if (requestId === coverageRequest) status(`${countText} Coverage unavailable: ${error.message}`); }
  }
  async function start() {
    if (ready || starting || !el("optout-map") || !window.L || typeof state === "undefined" || !state.dataLoaded || !state.nationalSummary.length) return;
    starting = true;
    try {
      addControls();
      if (!map) map = L.map("optout-map",{minZoom:5,maxZoom:14,preferCanvas:true}).fitBounds([[49,-11],[61,3]]);
      if (!map.getPane("msoaPane")) {
        L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",{maxZoom:14,attribution:'&copy; OpenStreetMap contributors'}).addTo(map);
        map.createPane("msoaPane").style.zIndex = 410;
        map.createPane("coveragePane").style.zIndex = 420;
        map.createPane("hospitalPane").style.zIndex = 450;
      }
      if (!msoaLayer) buildMsoas(); applyLayers();
      status("MSOA prevalence loaded. Loading hospitals...");
      if (!yesLayer) await loadHospitals();
      await updateCoverage();
      ready = true;
    } catch (error) { status(`A&E map could not load: ${error.message}`); console.error(error); }
    finally { starting = false; if (map) setTimeout(()=>map.invalidateSize(),150); }
  }
  function refresh() {
    if (!el("ae-optout")?.classList.contains("active")) return;
    start(); if (map) setTimeout(()=>map.invalidateSize(),150);
  }
  document.addEventListener("DOMContentLoaded",()=>{
    const panel = el("ae-optout");
    if (panel) new MutationObserver(refresh).observe(panel,{attributes:true,attributeFilter:["class"]});
    document.querySelectorAll('[data-tab="ae-optout"]').forEach(b=>b.addEventListener("click",()=>setTimeout(refresh,100)));
    refresh();
  });
})();
