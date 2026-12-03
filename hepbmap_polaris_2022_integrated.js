"use strict";
/* HepBMap Polaris 2022 integrated estimates and lower/upper scenarios.
 * Include after app.js, instead of ALL earlier Polaris add-ons.
 * Existing tables are extended in place, not duplicated.
 */
(() => {
  const oldLoad = loadData;
  const oldNational = calculateNationalSummary;
  const oldAppend = appendRows;
  const oldOverview = renderOverview;
  const oldMapSummary = renderMapSummary;
  const oldProfile = renderSelectedMsoaProfile;
  const oldCountryProfile = renderCountryProfile;
  const oldAuthorityDetails = renderAuthorityDetails;
  const oldMap = renderMap;
  const oldDownload = downloadCsv;
  let source = new Map();
  const fmt = x => formatNumber(x);
  const num = x => Number(x) || 0;

  function countryBounds(country, population) {
    const entry = source.get(String(country));
    const fallback = num(state.prevalenceByCountry.get(String(country)));
    return {
      lower: num(population) * (Number.isFinite(entry?.lower) ? entry.lower : fallback) / 100,
      upper: num(population) * (Number.isFinite(entry?.upper) ? entry.upper : fallback) / 100
    };
  }
  function bounds(records, selected = state.selectedCountries) {
    let lower = 0, upper = 0;
    for (const rec of records) {
      if (!selected.has(rec.country)) continue;
      const b = countryBounds(rec.country, rec.population);
      lower += b.lower;
      upper += b.upper;
    }
    return {lower, upper};
  }
  function rangeText(row) {
    return `${fmt(row.lowerCases)}–${fmt(row.upperCases)}`;
  }
  function putNote(parent, id, text) {
    if (!parent) return;
    let el = document.getElementById(id);
    if (!el) {
      el = document.createElement("p");
      el.id = id;
      el.className = "help-text";
      parent.appendChild(el);
    }
    el.textContent = text;
  }
  function authorityTotals() {
    const grouped = new Map();
    for (const row of state.nationalSummary) {
      if (row.laCode === "UNKNOWN") continue;
      if (!grouped.has(row.laCode)) grouped.set(row.laCode, {lowerCases:0,upperCases:0});
      const item = grouped.get(row.laCode);
      item.lowerCases += row.lowerCases;
      item.upperCases += row.upperCases;
    }
    return grouped;
  }
  const expectedIndex = {
    "hotspot-table": 4,
    "country-area-table": 5,
    "authority-table": 4,
    "authority-msoa-table": 4,
    "country-data-table": 3,
    "msoa-data-table": 5,
    "detail-data-table": 6
  };
  function extendHeaders(id) {
    const tr = document.querySelector(`#${id} thead tr`);
    if (!tr || tr.querySelector(".polaris-lower-heading")) return;
    const index = expectedIndex[id] + 1;
    const next = tr.children[index] || null;
    for (const [label, cls] of [["Lower scenario", "polaris-lower-heading"], ["Upper scenario", "polaris-upper-heading"]]) {
      const th = document.createElement("th");
      th.className = cls;
      th.textContent = label;
      tr.insertBefore(th, next);
    }
  }
  const targetTables = new Set([
    "hotspot-table", "country-area-table", "authority-table", "authority-msoa-table",
    "country-data-table", "msoa-data-table", "detail-data-table"
  ]);

  loadData = async function () {
    await oldLoad();
    const response = await fetch("data/hepbmap_polaris_2022.json", {cache:"no-cache"});
    if (!response.ok) throw new Error(`Cannot load Polaris 2022 JSON (HTTP ${response.status})`);
    const entries = await response.json();
    if (!Array.isArray(entries)) throw new Error("Invalid Polaris 2022 data");
    source = new Map(entries.map(r => [String(r.COB), r]));
    state.countrySummary = state.countrySummary.map(row => {
      const entry = source.get(String(row.COB));
      const central = Number.isFinite(entry?.central) ? entry.central : num(row.prevalence_percent);
      return {...row, prevalence_percent:central, expected_cases:num(row.population)*central/100};
    });
  };

  calculateNationalSummary = function () {
    const rows = oldNational();
    for (const row of rows) {
      const b = bounds(state.recordsByMsoa.get(row.code) || []);
      row.lowerCases = b.lower;
      row.upperCases = b.upper;
    }
    return rows;
  };

  // Existing renderers call appendRows before createDataTable.
  // Add two real numeric columns to each existing table, preserving DataTables.
  appendRows = function (id, rows) {
    if (!targetTables.has(id)) return oldAppend(id, rows);
    extendHeaders(id);
    const byCode = new Map(state.nationalSummary.map(r => [r.code, r]));
    const authorities = authorityTotals();
    const augmented = rows.map(cells => {
      let lower = 0, upper = 0;
      if (id === "country-data-table") {
        const name = String(cells[0]).replace(/&amp;/g,"&");
        const country = state.countrySummary.find(r => r.COB === name);
        const b = countryBounds(name, country?.population || 0);
        lower = b.lower; upper = b.upper;
      } else if (id === "authority-table") {
        const item = authorities.get(String(cells[1]));
        lower = item?.lowerCases || 0; upper = item?.upperCases || 0;
      } else if (id === "country-area-table") {
        const country = document.getElementById("profile-country-select")?.value;
        const population = Number(String(cells[4]).replace(/,/g,""));
        const b = countryBounds(country, population);
        lower = b.lower; upper = b.upper;
      } else if (id === "detail-data-table") {
        const population = Number(String(cells[4]).replace(/,/g,""));
        const b = countryBounds(cells[3], population);
        lower = b.lower; upper = b.upper;
      } else {
        const codeIndex = id === "authority-msoa-table" ? 1 : 1;
        const area = byCode.get(String(cells[codeIndex]));
        lower = area?.lowerCases || 0; upper = area?.upperCases || 0;
      }
      const result = cells.slice();
      result.splice(expectedIndex[id] + 1, 0, fmt(lower), fmt(upper));
      return result;
    });
    return oldAppend(id, augmented);
  };

  renderOverview = function () {
    oldOverview();
    const all = new Set(state.countrySummary.map(r => String(r.COB)));
    const total = bounds(state.detail.map(r => ({country:String(r.COB),population:num(r.population)})), all);
    putNote(document.getElementById("overview-cases")?.parentElement,
      "polaris-overview-range", `Lower–upper scenario: ${fmt(total.lower)}–${fmt(total.upper)} expected cases`);
  };
  renderMapSummary = function () {
    oldMapSummary();
    const lower = state.currentSummary.reduce((s,r)=>s+r.lowerCases,0);
    const upper = state.currentSummary.reduce((s,r)=>s+r.upperCases,0);
    const summary = document.getElementById("map-summary");
    if (summary) {
      putNote(summary.parentElement, "polaris-map-range", `Displayed areas, lower–upper scenario: ${fmt(lower)}–${fmt(upper)} expected cases`);
    }
  };
  renderSelectedMsoaProfile = function () {
    oldProfile();
    const row = state.nationalSummary.find(r => r.code === state.selectedMsoaCode);
    if (row) putNote(document.getElementById("msoa-profile"), "polaris-msoa-range",
      `Central: ${fmt(row.expectedCases)} | Lower: ${fmt(row.lowerCases)} | Upper: ${fmt(row.upperCases)} expected cases`);
  };
  renderCountryProfile = function () {
    oldCountryProfile();
    const country = document.getElementById("profile-country-select")?.value;
    if (!country) return;
    const entry = source.get(country);
    const central = state.prevalenceByCountry.get(country);
    putNote(document.getElementById("country-profile-card"), "polaris-country-range",
      `Prevalence: ${fmt(central)}% (lower ${fmt(entry?.lower ?? central)}%, upper ${fmt(entry?.upper ?? central)}%)`);
  };
  renderAuthorityDetails = function () {
    oldAuthorityDetails();
    const code = document.getElementById("profile-authority-select")?.value;
    const b = authorityTotals().get(code);
    if (!b) return;
    const table = document.getElementById("authority-contributions-table");
    const container = table?.closest(".table-wrapper")?.parentElement;
    putNote(container, "polaris-authority-range", `Local Authority lower–upper scenario: ${fmt(b.lowerCases)}–${fmt(b.upperCases)} expected cases`);
  };
  // Update tooltip content on every hover, after the base map has bound its tooltip.
  // Avoid timing-dependent setTimeout updates and duplicate range text.
  renderMap = function () {
    oldMap();
    if (!state.geoLayer) return;
    state.geoLayer.eachLayer(layer => {
      if (layer._polarisRangeHoverInstalled) return;
      layer._polarisRangeHoverInstalled = true;
      layer.on("tooltipopen", () => {
        const row = state.currentSummary.find(r => r.code === String(layer.feature?.properties?.msoa21_code));
        const tooltip = layer.getTooltip();
        if (!row || !tooltip) return;
        const html = tooltip.getContent();
        const clean = String(html).split('<!-- polaris-range -->')[0];
        layer.setTooltipContent(`${clean}<!-- polaris-range --><br><strong>Expected CHB cases (central):</strong> ${fmt(row.expectedCases)}<br><strong>Lower scenario:</strong> ${fmt(row.lowerCases)}<br><strong>Upper scenario:</strong> ${fmt(row.upperCases)}`);
      });
    });
  };
  // Preserve the original CSVs and insert bounds immediately after central cases.
  downloadCsv = function (filename, headers, rows) {
    const name = String(filename);
    const byCode = new Map(state.nationalSummary.map(r => [r.code,r]));
    const authorities = authorityTotals();
    let expectedAt = -1;
    let type = "";
    if (name.startsWith("CHB_MSOA_country_")) { expectedAt = 6; type = "detail"; }
    else if (name.startsWith("CHB_country_profile_")) { expectedAt = 4; type = "countryProfile"; }
    else if (name.startsWith("CHB_hotspots_")) { expectedAt = 4; type = "area"; }
    else if (name.startsWith("CHB_MSOA_")) { expectedAt = 5; type = "area"; }
    else if (name.startsWith("CHB_Local_Authorities_")) { expectedAt = 4; type = "authority"; }
    else if (name.startsWith("CHB_country_")) { expectedAt = 3; type = "country"; }
    if (expectedAt < 0) return oldDownload(filename,headers,rows);
    const updated = rows.map(row => {
      let b = {lower:0,upper:0};
      if (type === "area") {
        const area = byCode.get(String(row[1]));
        b = {lower:area?.lowerCases ?? 0, upper:area?.upperCases ?? 0};
      } else if (type === "authority") {
        const a = authorities.get(String(row[1]));
        b = {lower:a?.lowerCases ?? 0,upper:a?.upperCases ?? 0};
      } else if (type === "country") b = countryBounds(row[0],row[1]);
      else if (type === "detail") b = countryBounds(row[3],row[4]);
      else if (type === "countryProfile") b = countryBounds(document.getElementById("profile-country-select")?.value,row[3]);
      const out = row.slice();
      out.splice(expectedAt + 1,0,b.lower,b.upper);
      return out;
    });
    const updatedHeaders = headers.slice();
    updatedHeaders.splice(expectedAt + 1,0,"Lower scenario (expected cases)","Upper scenario (expected cases)");
    return oldDownload(filename,updatedHeaders,updated);
  };
  document.addEventListener("DOMContentLoaded", () => {
    const p = document.createElement("p");
    p.className = "help-text";
    p.textContent = "Polaris 2022 central estimates. Lower and upper figures are scenario bounds, not combined 95% uncertainty intervals. Origin-country population weighting is used for ONS groups; three categories without Polaris data retain previous prevalence.";
    document.getElementById("map-summary")?.insertAdjacentElement("afterend",p);
  });
})();
