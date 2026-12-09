"use strict";

/* HepBMap regional analysis. Independent Leaflet map; reuses app.js model. */
(function () {
  const PATHS = {
    boundaries: "data/england_regions.geojson?v=3",
    lookup: "data/la_to_region.json?v=4"
  };
  let map = null;
  let layer = null;
  let lookup = null;
  let boundaries = null;
  let regionalRows = [];
  let selectedMetric = "expectedCases";
  let ready = false;
  let starting = false;
  let lastSignature = "";
  let calculationWarning = "";
  let selectedRegionCode = null;
  let driveMinutes = 30;
  const accessCache = new Map();
  let accessStatus = "Not calculated";

  const el = id => document.getElementById(id);
  const integer = n => Number.isFinite(n) ? Math.round(n).toLocaleString("en-GB") : "Unavailable";
  const decimal = (n, digits = 2) => Number.isFinite(n) ? n.toLocaleString("en-GB", { minimumFractionDigits: digits, maximumFractionDigits: digits }) : "Unavailable";
  const escape = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&#39;"}[c]));

  async function getJson(url) {
    const response = await fetch(url, { cache: "no-store" });
    if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
    const text = await response.text();
    if (!text.trim()) throw new Error(`${url} is empty`);
    try { return JSON.parse(text); }
    catch (err) { throw new Error(`${url} is not valid JSON: ${err.message}`); }
  }

  function modelReady() {
    return typeof state !== "undefined" && state.dataLoaded &&
      Array.isArray(state.nationalSummary) && state.nationalSummary.length > 0;
  }

  function signature() {
    return Array.from(state.selectedCountries).sort().join("|");
  }

  function calculate() {
    // Use the same full-geography model as app.js, not its threshold/top-N filtered display.
    const grouped = new Map(boundaries.features.map(f => [f.properties.RGN21CD, {
      code: f.properties.RGN21CD, name: f.properties.RGN21NM,
      population: 0, expectedCases: 0, prevalence: null, msoas: 0
    }]));
    const unmatched = new Set();
    let englishMsoas = 0;
    for (const msoa of state.nationalSummary) {
      const match = lookup[msoa.laCode];
      if (!match) {
        // Welsh LA codes begin with W and are intentionally excluded.
        if (!String(msoa.laCode).startsWith("W")) unmatched.add(String(msoa.laCode));
        continue;
      }
      const region = grouped.get(match.regionCode);
      if (!region) { unmatched.add(String(msoa.laCode)); continue; }
      region.population += msoa.population;
      region.expectedCases += msoa.expectedCases;
      region.msoas++;
      englishMsoas++;
    }
    calculationWarning = unmatched.size ? `Regional totals incomplete: unmatched English Local Authority codes: ${Array.from(unmatched).join(", ")}. Update the lookup before using the figures.` : "";
    if (!englishMsoas || Array.from(grouped.values()).some(r => r.msoas === 0)) {
      calculationWarning = "Regional totals incomplete: one or more regions have no assigned MSOAs.";
    }
    regionalRows = Array.from(grouped.values()).map(r => ({
      ...r, prevalence: r.population > 0 ? 100 * r.expectedCases / r.population : null
    }));
    if (lastSignature && lastSignature !== signature()) { accessCache.clear(); accessStatus = "Not calculated"; }
    lastSignature = signature();
  }


  // Population-weighted MSOA representative-point approximation, NOT exact residential coverage.
  // Each MSOA's full modelled population is allocated to its polygon's bounding-box centre.
  function boundsOfCoordinates(coords, bounds = [Infinity, Infinity, -Infinity, -Infinity]) {
    if (typeof coords[0] === "number") {
      bounds[0] = Math.min(bounds[0], coords[0]); bounds[1] = Math.min(bounds[1], coords[1]);
      bounds[2] = Math.max(bounds[2], coords[0]); bounds[3] = Math.max(bounds[3], coords[1]);
    } else for (const child of coords) boundsOfCoordinates(child, bounds);
    return bounds;
  }
  function pointInRing(point, ring) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[i], b = ring[j];
      if ((a[1] > point[1]) !== (b[1] > point[1]) &&
          point[0] < (b[0] - a[0]) * (point[1] - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
    }
    return inside;
  }
  function prepareCoverage(geojson) {
    const polygons = [];
    for (const feature of geojson.features || []) {
      const g = feature.geometry;
      if (!g) continue;
      const groups = g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : [];
      for (const rings of groups) polygons.push({ rings, bbox: boundsOfCoordinates(rings) });
    }
    if (!polygons.length) throw new Error("Coverage file has no polygon geometries.");
    const bb = polygons[0].bbox;
    if (Math.abs(bb[0]) > 180 || Math.abs(bb[1]) > 90) throw new Error("Coverage coordinates are not longitude/latitude.");
    return polygons;
  }
  function pointCovered(point, polygons) {
    for (const poly of polygons) {
      const b = poly.bbox;
      if (point[0] < b[0] || point[0] > b[2] || point[1] < b[1] || point[1] > b[3]) continue;
      if (pointInRing(point, poly.rings[0]) && !poly.rings.slice(1).some(ring => pointInRing(point, ring))) return true;
    }
    return false;
  }
  async function calculateAccessibility(minutes) {
    if (accessCache.has(minutes)) { applyAccess(accessCache.get(minutes)); return; }
    accessStatus = `Calculating ${minutes}-minute accessibility...`;
    if (el("regional-access")) el("regional-access").textContent = accessStatus;
    const coverage = await getJson(`ae_bbv_coverage/covered_${minutes}min.geojson?v=2`);
    const polygons = prepareCoverage(coverage);
    if (!state.geojson?.features?.length) throw new Error("MSOA boundaries are not loaded.");
    const lookupByMsoa = new Map(state.nationalSummary.map(r => [r.code, r]));
    const results = new Map(regionalRows.map(r => [r.code, { population: 0, covered: 0, assigned: 0 }]));
    let unmatched = 0;
    for (const f of state.geojson.features) {
      const code = f.properties?.msoa21_code;
      const row = lookupByMsoa.get(code);
      if (!row || !f.geometry) continue;
      const region = lookup[row.laCode]?.regionCode;
      if (!region || !results.has(region)) { if (!String(row.laCode).startsWith("W")) unmatched++; continue; }
      const b = boundsOfCoordinates(f.geometry.coordinates);
      const point = [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
      const result = results.get(region);
      result.population += row.population;
      result.assigned++;
      if (pointCovered(point, polygons)) result.covered += row.population;
    }
    if (unmatched) throw new Error(`${unmatched} English MSOAs could not be assigned to a region.`);
    if (Array.from(results.values()).some(x => !x.assigned)) throw new Error("Coverage calculation has regions without MSOAs.");
    accessCache.set(minutes, results);
    applyAccess(results);
  }
  function applyAccess(results) {
    for (const r of regionalRows) {
      const result = results.get(r.code);
      r.access = result && result.population > 0 ? 100 * result.covered / result.population : null;
      r.accessCovered = result?.covered ?? null;
    }
    accessStatus = "ready";
    renderCards(); renderTable(); paint();
  }
  async function refreshAccess() {
    try { await calculateAccessibility(driveMinutes); }
    catch (err) {
      console.error("Regional accessibility:", err);
      accessStatus = `Unavailable: ${err.message}`;
      if (el("regional-access")) el("regional-access").textContent = "Unavailable";
      renderTable();
    }
  }

  function metricValue(r) { return r[selectedMetric]; }
  function metricLabel() {
    return selectedMetric === "expectedCases" ? "Estimated CHB cases" : selectedMetric === "prevalence" ? "Estimated CHB prevalence (%)" : `${driveMinutes}-minute BBV A&E access (%)`;
  }
  function colour(value) {
    const values = regionalRows.map(metricValue).filter(Number.isFinite);
    if (!Number.isFinite(value) || !values.length) return "#cccccc";
    const min = Math.min(...values), max = Math.max(...values);
    const colours = ["#ffffcc", "#ffeda0", "#fed976", "#feb24c", "#fd8d3c", "#f03b20", "#bd0026"];
    const proportion = max === min ? 1 : (value - min) / (max - min);
    return colours[Math.min(colours.length - 1, Math.floor(proportion * colours.length))];
  }

  function popup(r) {
    return `<strong>${escape(r.name)}</strong><br>Estimated CHB cases: <strong>${integer(r.expectedCases)}</strong>` +
      `<br>Included population: ${integer(r.population)}` +
      `<br>Estimated prevalence among included population: <strong>${decimal(r.prevalence)}%</strong>` +
      `<br>MSOAs: ${integer(r.msoas)}` + `<br>${driveMinutes}-minute BBV A&E access (MSOA point approximation): ${Number.isFinite(r.access) ? decimal(r.access) + "%" : "Not yet calculated"}`;
  }

  function paint() {
    if (!layer) return;
    const byCode = new Map(regionalRows.map(r => [r.code, r]));
    layer.eachLayer(polygon => {
      const r = byCode.get(polygon.feature.properties.RGN21CD);
      polygon.setStyle({
        fillColor: r ? colour(metricValue(r)) : "#cccccc",
        fillOpacity: 0.75, color: polygon.feature.properties.RGN21CD === selectedRegionCode ? "#102a43" : "#ffffff",
        weight: polygon.feature.properties.RGN21CD === selectedRegionCode ? 5 : 1.5, opacity: 1
      });
      if (r) {
        if (r.code === selectedRegionCode) polygon.bringToFront();
        polygon.bindTooltip(`${escape(r.name)}: ${selectedMetric === "expectedCases" ? integer(r.expectedCases) : decimal(metricValue(r)) + "%"}`, { sticky: true });
        polygon.bindPopup(popup(r));
      }
    });
    const values = regionalRows.map(metricValue).filter(Number.isFinite);
    const legend = el("regional-scale");
    if (legend && values.length) legend.textContent = `${metricLabel()}: ${selectedMetric === "expectedCases" ? integer(Math.min(...values)) + " to " + integer(Math.max(...values)) : decimal(Math.min(...values)) + "% to " + decimal(Math.max(...values)) + "%"}`;
  }

  function renderCards() {
    if (calculationWarning) {
      if (el("regional-cases")) el("regional-cases").textContent = "Incomplete";
      if (el("regional-prevalence")) el("regional-prevalence").textContent = "Incomplete";
      if (el("regional-access")) el("regional-access").textContent = "Not yet calculated";
      return;
    }
    const population = regionalRows.reduce((sum, r) => sum + r.population, 0);
    const cases = regionalRows.reduce((sum, r) => sum + r.expectedCases, 0);
    if (el("regional-cases")) el("regional-cases").textContent = integer(cases);
    if (el("regional-prevalence")) el("regional-prevalence").textContent = population > 0 ? `${decimal(100 * cases / population)}%` : "Unavailable";
    // No population-weighted isochrone analysis has been done yet. Do not invent access percentages.
    const total = regionalRows.reduce((n, r) => n + r.population, 0);
    const covered = regionalRows.reduce((n, r) => n + (r.accessCovered || 0), 0);
    if (el("regional-access")) el("regional-access").textContent = accessStatus === "ready" && total > 0 ? `${decimal(100 * covered / total)}% (${driveMinutes} min)` : accessStatus;
  }

  function renderTable() {
    const host = el("regional-table");
    if (!host) return;
    const rows = regionalRows.slice().sort((a, b) => b.expectedCases - a.expectedCases);
    // Scoped table styling overrides global DataTables alignment without affecting other tabs.
    if (!el("regional-table-styles")) {
      const style = document.createElement("style");
      style.id = "regional-table-styles";
      style.textContent = `
        #regional-results-table { width:100%; border-collapse:collapse; table-layout:auto; }
        #regional-results-table th, #regional-results-table td {
          padding:10px 12px; border-bottom:1px solid #d6dce3; vertical-align:middle;
          text-align:right !important; font-variant-numeric:tabular-nums;
        }
        #regional-results-table th:first-child, #regional-results-table td:first-child {
          text-align:left !important;
        }
        #regional-results-table thead th { font-weight:700; white-space:normal; }
        #regional-results-table tbody tr:nth-child(even) { background:rgba(128,128,128,.07); }
        #regional-results-table tbody tr.regional-selected { background:#fff0b3; font-weight:700; }
      `;
      document.head.appendChild(style);
    }
    host.innerHTML = (calculationWarning ? `<p role="alert" style="color:#9b1c1c;font-weight:600">${escape(calculationWarning)}</p>` : "") + `<div style="overflow-x:auto"><table class="display" style="width:100%;border-collapse:collapse" id="regional-results-table"><thead><tr>` +
      `<th>Region</th><th>MSOAs</th><th>Included population</th><th>Estimated CHB cases</th><th>Estimated prevalence (%)</th><th>${driveMinutes}-min BBV A&E access (%)</th></tr></thead><tbody>` +
      rows.map(r => `<tr data-region-code="${escape(r.code)}" class="${r.code === selectedRegionCode ? "regional-selected" : ""}"><td>${escape(r.name)}</td><td>${integer(r.msoas)}</td><td>${integer(r.population)}</td><td>${integer(r.expectedCases)}</td><td>${decimal(r.prevalence)}</td><td>${Number.isFinite(r.access) ? decimal(r.access) : "Pending"}</td></tr>`).join("") +
      `</tbody></table></div><p style="font-size:.85rem;margin-top:8px">Prevalence denominator: population included in the HepBMap country-of-birth model, not necessarily the full regional population. Wales excluded. Driving-time accessibility is a population-weighted MSOA bounding-box-centre approximation, not exact population coverage; partially covered MSOAs are not split.</p>`;
    host.querySelectorAll("tr[data-region-code]").forEach(row => {
      row.style.cursor = "pointer";
      row.addEventListener("click", () => selectRegion(row.dataset.regionCode));
    });
  }

  function selectRegion(code) {
    selectedRegionCode = code;
    paint();
    // Keep the table and map selection in sync without recreating the table.
    el("regional-table")?.querySelectorAll("tr[data-region-code]").forEach(row => {
      row.classList.toggle("regional-selected", row.dataset.regionCode === code);
    });
    layer?.eachLayer(polygon => {
      if (polygon.feature.properties.RGN21CD === code) {
        polygon.bringToFront();
        polygon.openPopup();
      }
    });
  }

  function download() {
    if (calculationWarning) { alert("Regional estimates are incomplete. Update the Local Authority lookup before downloading."); return; }
    const headers = ["Region", "Region code", "MSOAs", "Included population", "Estimated CHB cases", "Estimated prevalence (%)", `${driveMinutes}-minute BBV A&E access (%)`, "Accessibility method"];
    const quote = v => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const rows = regionalRows.slice().sort((a,b) => b.expectedCases - a.expectedCases);
    const csv = [headers, ...rows.map(r => [r.name, r.code, r.msoas, r.population, r.expectedCases, r.prevalence, r.access, "Population-weighted MSOA bounding-box-centre approximation"])].map(r => r.map(quote).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a"); a.href = url; a.download = "HepBMap_regional_CHB_estimates.csv";
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function addControls() {
    const host = el("regional-map");
    if (!host || el("regional-metric")) return;
    const controls = document.createElement("div");
    controls.style.margin = "12px 0";
    controls.innerHTML = `<label for="regional-metric">Colour regions by: </label>` +
      `<select id="regional-metric"><option value="expectedCases">Estimated CHB cases</option><option value="prevalence">Estimated CHB prevalence (%)</option><option value="access">BBV A&E driving-time access (%)</option></select>` +
      ` <label for="regional-minutes">Drive time:</label> <select id="regional-minutes"><option>15</option><option selected>30</option><option>45</option><option>60</option></select>` +
      ` <button type="button" id="regional-download">Download regional CSV</button>` +
      `<div id="regional-scale" aria-live="polite" style="margin-top:8px;font-size:.9rem"></div>`;
    host.parentNode.insertBefore(controls, host);
    el("regional-metric").addEventListener("change", event => { selectedMetric = event.target.value; paint(); });
    el("regional-download").addEventListener("click", download);
    el("regional-minutes").addEventListener("change", async event => {
      driveMinutes = Number(event.target.value);
      regionalRows.forEach(r => { r.access = null; r.accessCovered = null; });
      await refreshAccess();
      paint();
    });
  }

  function createMap() {
    const host = el("regional-map");
    if (!host) throw new Error("#regional-map not found in the Regions tab.");
    map = L.map(host, { minZoom: 3, maxZoom: 12, zoomSnap: 0.5, preferCanvas: true });
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>'
    }).addTo(map);
    layer = L.geoJSON(boundaries, {
      style: { fillColor: "#cccccc", fillOpacity: 0.75, color: "#fff", weight: 1.5 },
      onEachFeature(feature, polygon) {
        polygon.on("click", () => selectRegion(feature.properties.RGN21CD));
      }
    }).addTo(map);
    map.invalidateSize();
    map.fitBounds(layer.getBounds(), { padding: [20, 20] });
    paint();
  }

  function showError(err) {
    console.error("Regional analysis:", err);
    for (const id of ["regional-cases", "regional-prevalence", "regional-access"]) {
      if (el(id)) el(id).textContent = "Unavailable";
    }
    if (el("regional-table")) el("regional-table").textContent = `Regional data could not be calculated: ${err.message}`;
  }

  async function openRegions() {
    if (starting) return;
    starting = true;
    try {
      // Draw the boundaries first. A missing lookup or model must never hide the map.
      if (!boundaries) {
        boundaries = await getJson(PATHS.boundaries);
        if (boundaries.type !== "FeatureCollection" || boundaries.features.length !== 9) {
          throw new Error("Expected nine ONS region boundaries.");
        }
      }
      if (!map) {
        createMap();
      }
      if (!lookup) lookup = await getJson(PATHS.lookup);
      if (!modelReady()) {
        throw new Error("HepBMap MSOA estimates are not ready. Allow the main website to finish loading.");
      }
      if (!ready || lastSignature !== signature()) calculate();
      addControls();
      paint();
      renderCards();
      renderTable();
      ready = true;
      if (accessStatus !== "ready") await refreshAccess();
    } catch (err) {
      showError(err);
    } finally {
      if (map && layer) {
        setTimeout(() => {
          map.invalidateSize();
          map.fitBounds(layer.getBounds(), { padding: [20, 20] });
        }, 150);
      }
      starting = false;
    }
  }

  document.addEventListener("DOMContentLoaded", () => {
    const button = document.querySelector('.tab-button[data-tab="regions"]');
    if (button) button.addEventListener("click", () => setTimeout(openRegions, 60));
    if (el("regions")?.classList.contains("active")) setTimeout(openRegions, 500);
  });
})();
