"use strict";
/* HepBMap: English IMD 2025 MSOA context.
 * Load AFTER app.js and the existing Polaris integrated script.
 * Does not modify HBV prevalence or geographic boundaries.
 */
(() => {
  const previousLoad = loadData;
  const previousNational = calculateNationalSummary;
  const previousMetric = getMetricValue;
  const previousColour = createColourFunction;
  const previousLegend = renderLegend;
  const previousProfile = renderSelectedMsoaProfile;
  const previousAppend = appendRows;
  const previousCsv = downloadCsv;
  const previousMap = renderMap;
  let deprivation = new Map();

  const metric = () => document.getElementById("metric-select")?.value;
  const number = value => Number.isFinite(value) ? formatNumber(value) : "Not available";
  const decile = row => row?.imd_msoa_decile_derived;
  const hasImd = row => Number.isInteger(decile(row)) && decile(row) >= 1 && decile(row) <= 10;
  const decileLabel = row => hasImd(row) ? `${decile(row)} / 10` : "Not available (Wales or unmatched)";
  const highBurden = rows => {
    const values = rows.map(r => r.expectedCases).filter(Number.isFinite).sort((a,b) => a-b);
    if (!values.length) return Infinity;
    return calculateQuantile(values, 0.75);
  };
  const imdColors = ["#67000d", "#a50f15", "#cb181d", "#ef3b2c", "#fb6a4a", "#fc9272", "#fcbba1", "#fee0d2", "#fff5f0", "#f7fbff"];
  const combinedColors = {
    lowLow: "#d9d9d9",
    highCHB: "#4575b4",
    highIMD: "#d95f0e",
    both: "#762a83"
  };

  loadData = async function loadDataWithIMD() {
    await previousLoad();
    const response = await fetch("data/msoa_deprivation.json", {cache:"no-cache"});
    if (!response.ok) throw new Error(`Could not load IMD 2025 data (HTTP ${response.status})`);
    const data = await response.json();
    if (!Array.isArray(data)) throw new Error("IMD JSON must contain an array");
    deprivation = new Map(data.map(r => [String(r.msoa21_code), r]));
    if (!deprivation.size || ![...deprivation.values()].some(hasImd)) {
      throw new Error("IMD JSON does not contain derived MSOA deciles. Upload the version with deciles.");
    }
  };

  calculateNationalSummary = function summaryWithIMD() {
    const rows = previousNational();
    for (const row of rows) {
      const item = deprivation.get(String(row.code));
      row.imd_msoa_decile_derived = item?.imd_msoa_decile_derived ?? null;
      row.imd_mean_score = item?.imd_mean_score ?? null;
      row.imd_bottom10_pct = item?.imd_bottom10_pct ?? null;
      row.imd_bottom20_pct = item?.imd_bottom20_pct ?? null;
    }
    return rows;
  };

  getMetricValue = function metricWithIMD(row) {
    if (metric() === "imd_decile") return hasImd(row) ? 11 - decile(row) : null;
    if (metric() === "chb_imd") return row.expectedCases;
    return previousMetric(row);
  };

  createColourFunction = function coloursWithIMD(rows) {
    if (metric() === "imd_decile") {
      return {
        colour(value) {
          if (!Number.isFinite(value)) return "#bdbdbd";
          const d = 11 - Math.round(value);
          return imdColors[Math.max(0,Math.min(9,d-1))];
        },
        palette: imdColors,
        breaks: Array.from({length:11}, (_,i) => i),
        scaleType: "bins",
        minimum: 1,
        maximum: 10,
        imdMode: true
      };
    }
    if (metric() === "chb_imd") {
      const threshold = highBurden(rows);
      return {
        colour(value) { return "#bdbdbd"; },
        palette: Object.values(combinedColors),
        breaks: [0,1,2,3,4],
        scaleType: "bins",
        minimum: 0,
        maximum: 4,
        combinedMode: true,
        threshold
      };
    }
    return previousColour(rows);
  };

  // Preserve the original map renderer and all its filters. Replace only
  // polygon fills after it finishes, when a combined mode is selected.
  renderMap = function renderMapWithIMD() {
    previousMap();
    if (metric() !== "chb_imd") return;
    window.setTimeout(() => {
      if (!state.geoLayer || metric() !== "chb_imd") return;
      const rows = state.currentSummary;
      const threshold = highBurden(rows);
      const byCode = new Map(rows.map(r => [String(r.code),r]));
      state.geoLayer.eachLayer(layer => {
        const row = byCode.get(String(layer.feature?.properties?.msoa21_code));
        if (!row) return;
        const fill = !hasImd(row) ? "#bdbdbd" :
          (row.expectedCases >= threshold && decile(row) <= 2) ? combinedColors.both :
          row.expectedCases >= threshold ? combinedColors.highCHB :
          decile(row) <= 2 ? combinedColors.highIMD : combinedColors.lowLow;
        layer.setStyle({fillColor:fill});
      });
    }, 130);
  };

  renderLegend = function legendWithIMD(scale) {
    if (!scale.imdMode && !scale.combinedMode) return previousLegend(scale);
    if (state.legend) state.map.removeControl(state.legend);
    state.legend = L.control({position:"bottomright"});
    state.legend.onAdd = () => {
      const box = L.DomUtil.create("div", "leaflet-control");
      box.style.cssText = "background:#fff;padding:10px 12px;border:1px solid #aaa;border-radius:5px;max-width:240px;color:#222;font-size:12px;line-height:1.4";
      const heading = document.createElement("strong");
      heading.textContent = scale.imdMode ? "Derived MSOA IMD decile (England)" : "CHB burden × deprivation";
      box.appendChild(heading);
      const items = scale.imdMode
        ? imdColors.map((color,i) => [color,`Decile ${i+1}${i===0?" (most deprived)":""}`])
        : [[combinedColors.lowLow,"Neither higher CHB nor high deprivation"],
           [combinedColors.highCHB,"Higher CHB burden only"],
           [combinedColors.highIMD,"Most deprived 20% of MSOAs only"],
           [combinedColors.both,"Both higher CHB and high deprivation"]];
      for (const [color,label] of items) {
        const row = document.createElement("div");
        row.style.cssText = "display:flex;align-items:center;gap:7px;margin-top:3px";
        const swatch = document.createElement("span");
        swatch.style.cssText = `background:${color};width:16px;height:14px;border:1px solid #999;flex:none`;
        const text = document.createElement("span");
        text.textContent = label;
        row.append(swatch,text);
        box.appendChild(row);
      }
      const note = document.createElement("small");
      note.style.display = "block";
      note.style.marginTop = "6px";
      note.textContent = scale.imdMode
        ? "Grey = Wales or unavailable"
        : `Higher CHB = top 25% of displayed MSOAs (≥${formatNumber(scale.threshold)} cases). Grey = Wales/unavailable.`;
      box.appendChild(note);
      L.DomEvent.disableClickPropagation(box);
      L.DomEvent.disableScrollPropagation(box);
      return box;
    };
    state.legend.addTo(state.map);
  };

  renderSelectedMsoaProfile = function profileWithIMD() {
    previousProfile();
    const row = state.nationalSummary.find(r => r.code === state.selectedMsoaCode);
    const container = document.getElementById("msoa-profile");
    if (!row || !container) return;
    let panel = container.querySelector("#imd-msoa-context");
    if (!panel) {
      panel = document.createElement("div");
      panel.id = "imd-msoa-context";
      panel.className = "profile-card";
      container.appendChild(panel);
    }
    panel.replaceChildren();
    const heading = document.createElement("h3");
    heading.textContent = "Deprivation context (England IMD 2025)";
    panel.appendChild(heading);
    const lines = [
      ["Derived MSOA decile",decileLabel(row)],
      ["Population-weighted IMD score",number(row.imd_mean_score)],
      ["Residents in most deprived 10% of LSOAs",Number.isFinite(row.imd_bottom10_pct)?`${number(row.imd_bottom10_pct)}%`:"Not available"],
      ["Residents in most deprived 20% of LSOAs",Number.isFinite(row.imd_bottom20_pct)?`${number(row.imd_bottom20_pct)}%`:"Not available"]
    ];
    for (const [label,value] of lines) {
      const p = document.createElement("p");
      p.textContent = `${label}: ${value}`;
      panel.appendChild(p);
    }
    const caveat = document.createElement("small");
    caveat.textContent = "Area-level deprivation describes all residents, not specifically the modelled non-UK-born population. MSOA deciles are derived, not official LSOA deciles.";
    panel.appendChild(caveat);
  };

  // Add sortable deprivation fields to the existing DataTables without
  // changing their CHB/Polaris columns or sort indices.
  const tables = new Set(["hotspot-table","msoa-data-table","authority-msoa-table"]);
  appendRows = function appendWithIMD(id, rows) {
    if (!tables.has(id)) return previousAppend(id, rows);
    // First allow Polaris to add its own columns and matching headers.
    previousAppend(id, rows);
    const head = document.querySelector(`#${id} thead tr`);
    if (head && !head.querySelector(".imd-col")) {
      for (const name of ["IMD MSOA decile (derived)", "% in most deprived 20% of LSOAs"]) {
        const th = document.createElement("th");
        th.className = "imd-col";
        th.textContent = name;
        head.appendChild(th);
      }
    }
    const body = document.querySelector(`#${id} tbody`);
    if (!body) return;
    const byCode = new Map(state.nationalSummary.map(r => [String(r.code), r]));
    const trs = [...body.querySelectorAll("tr")];
    rows.forEach((cells, index) => {
      const tr = trs[index];
      if (!tr) return;
      const row = byCode.get(String(cells[1]));
      const values = [hasImd(row) ? String(decile(row)) : "N/A",
        Number.isFinite(row?.imd_bottom20_pct) ? String(row.imd_bottom20_pct) : "N/A"];
      for (const value of values) {
        const td = document.createElement("td");
        td.textContent = value;
        tr.appendChild(td);
      }
    });
  };

  downloadCsv = function downloadWithIMD(filename,headers,rows) {
    const name = String(filename);
    if (!name.startsWith("CHB_hotspots_") && !name.startsWith("CHB_MSOA_")) {
      return previousCsv(filename,headers,rows);
    }
    const byCode = new Map(state.nationalSummary.map(r => [String(r.code),r]));
    const enriched = rows.map(row => {
      const area = byCode.get(String(row[1]));
      return [...row,hasImd(area) ? decile(area) : "",area?.imd_bottom20_pct ?? ""];
    });
    return previousCsv(filename,
      [...headers,"IMD 2025 MSOA decile (derived)","% in most deprived 20% of LSOAs"],enriched);
  };
})();
