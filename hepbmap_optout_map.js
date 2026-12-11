"use strict";
/* Independent A&E opt-out map for HepBMap. No changes to the main map. */
(() => {
  const $ = id => document.getElementById(id);
  const postcode = s => String(s || "").toUpperCase().replace(/\s+/g, "");
  const valid = s => Number.isFinite(Number(s.latitude)) && Number.isFinite(Number(s.longitude)) && Math.abs(Number(s.latitude)) <= 90 && Math.abs(Number(s.longitude)) <= 180 && s.latitude != null && s.longitude != null;
  let map, green, red, coverage, initialized = false, initializing = false;
  const setStatus = text => { const el = $("optout-map-status"); if (el) el.textContent = text; };
  async function getJSON(path) {
    const response = await fetch(path, {cache:"no-cache"});
    if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
    return response.json();
  }
  function marker(site, participating) {
    const lat = Number(site.latitude), lon = Number(site.longitude);
    const m = L.circleMarker([lat,lon], {
      radius: 6.5, color: "#fff", weight: 1.5,
      fillColor: participating ? "#16a34a" : "#dc2626", fillOpacity: .95
    });
    const popup = document.createElement("div");
    const heading = document.createElement("strong"); heading.textContent = site.name || "A&E department";
    const detail = document.createElement("p");
    detail.textContent = `${site.postcode || "Postcode unavailable"} | ${participating ? "Reported opt-out BBV testing (7 Dec 2026)" : "Not recorded in the 7 Dec 2026 participating-site register"}`;
    popup.append(heading, detail);
    if (site.status) { const small = document.createElement("small"); small.textContent = `A&E listing: ${site.status}`; popup.append(small); }
    m.bindPopup(popup);
    return m;
  }
  function applyLayers() {
    if (!map) return;
    for (const [layer, id] of [[green,"show-optout-sites"],[red,"show-nonoptout-sites"],[coverage,"show-optout-30min"]]) {
      if (!layer || !$(id)) continue;
      if ($(id).checked) { if (!map.hasLayer(layer)) layer.addTo(map); }
      else if (map.hasLayer(layer)) map.removeLayer(layer);
    }
    if (green && map.hasLayer(green)) green.eachLayer(layer => layer.bringToFront());
    if (red && map.hasLayer(red)) red.eachLayer(layer => layer.bringToFront());
  }
  async function init() {
    if (initialized || initializing || !$("optout-map") || !window.L) return;
    initializing = true;
    try {
      map = L.map("optout-map", {preferCanvas:true}).setView([52.7,-1.6], 6);
      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom:19, attribution:'&copy; OpenStreetMap contributors'
      }).addTo(map);
      setStatus("Loading hospital locations and driving-time coverage...");
      const [all, testing] = await Promise.all([
        getJSON("data/ae_departments_geocoded.json"),
        getJSON("ae_hbv_optout_sites.json")
      ]);
      if (!Array.isArray(all) || !Array.isArray(testing)) throw new Error("Hospital data must be arrays");
      const testingByPost = new Map(testing.filter(s=>postcode(s.postcode)).map(s=>[postcode(s.postcode),s]));
      const allByPost = new Map(all.filter(s=>postcode(s.postcode)).map(s=>[postcode(s.postcode),s]));
      green = L.layerGroup(); red = L.layerGroup();
      let matched = 0, missing = 0;
      for (const site of all) {
        if (!valid(site)) {missing++; continue;}
        const isTesting = testingByPost.has(postcode(site.postcode));
        if (isTesting) matched++;
        marker(site,isTesting).addTo(isTesting ? green : red);
      }
      // Include participating hospitals absent from the general A&E register.
      let extra = 0;
      for (const site of testing) {
        if (!allByPost.has(postcode(site.postcode)) && valid(site)) {
          marker(site,true).addTo(green); extra++;
        }
      }
      applyLayers();
      const hospitalMessage = `${green.getLayers().length} reported participating sites; ${red.getLayers().length} other listed A&E sites` + (missing ? `; ${missing} without valid coordinates` : "") + ".";
      setStatus(hospitalMessage + " Loading 30-minute coverage...");
      try {
        const geo = await getJSON("data/ae_coverage/ae_bbv_coverage/covered_30min.geojson");
        if (geo.type !== "FeatureCollection" || !Array.isArray(geo.features) || geo.features.length !== 1) throw new Error("Invalid coverage GeoJSON");
        const meta = geo.features[0].properties || {};
        if (Number(meta.threshold_minutes) !== 30 || meta.coverage_type !== "covered" || Number(meta.hospital_count) !== 89 || meta.routing_engine !== "Valhalla") throw new Error("Coverage metadata mismatch");
        coverage = L.geoJSON(geo, {style:{color:"#2563eb",weight:1.3,fillColor:"#3b82f6",fillOpacity:.3},interactive:false});
        applyLayers();
        setStatus(hospitalMessage + " 30-minute modelled driving coverage loaded. Not live traffic.");
      } catch (err) {setStatus(hospitalMessage + " Coverage unavailable: " + err.message);}
      initialized = true;
    } catch (err) {
      setStatus("Unable to initialise A&E map: " + err.message);
    } finally { initializing = false; if (map) setTimeout(()=>map.invalidateSize(),150); }
  }
  function visible() { const panel = $("ae-optout"); return panel && panel.classList.contains("active"); }
  function refresh() { if (!visible()) return; init(); if (map) setTimeout(()=>map.invalidateSize(),180); }
  document.addEventListener("DOMContentLoaded", () => {
    for (const id of ["show-optout-sites","show-nonoptout-sites","show-optout-30min"]) {
      const el = $(id); if (el) el.addEventListener("change",applyLayers);
    }
    document.querySelectorAll('[data-tab="ae-optout"]').forEach(button => button.addEventListener("click",()=>setTimeout(refresh,100)));
    const panel = $("ae-optout");
    if (panel) new MutationObserver(refresh).observe(panel,{attributes:true,attributeFilter:["class"]});
    refresh();
  });
})();
