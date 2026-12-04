"use strict";
/* Dedicated deprivation analytics, loaded after app.js, Polaris and IMD add-ons. */
(() => {
  const originalLoad = loadData;
  const originalUpdate = updateAllOutputs;
  let imd = new Map();
  let map = null, polygons = null, mapMode = "decile";
  let lastSummary = [];
  const fmt = n => Number.isFinite(n) ? formatNumber(n) : "N/A";
  const colour = ["#67000d","#a50f15","#cb181d","#ef3b2c","#fb6a4a","#fc9272","#fcbba1","#fee0d2","#fff5f0","#f7fbff"];
  const combo = ["#d9d9d9","#4575b4","#d95f0e","#762a83"];
  const valid = r => Number.isInteger(r?.imd_msoa_decile_derived) && r.imd_msoa_decile_derived >= 1 && r.imd_msoa_decile_derived <= 10;
  const threshold = rows => {
    const vals = rows.map(r => r.expectedCases).filter(Number.isFinite).sort((a,b)=>a-b);
    return vals.length ? calculateQuantile(vals,.75) : Infinity;
  };

  loadData = async function loadWithDeprivation() {
    await originalLoad();
    const res = await fetch("data/msoa_deprivation.json", {cache:"no-cache"});
    if (!res.ok) throw new Error(`Deprivation data unavailable (HTTP ${res.status})`);
    const data = await res.json();
    if (!Array.isArray(data)) throw new Error("Invalid deprivation data");
    imd = new Map(data.map(r=>[String(r.msoa21_code),r]));
    if (![...imd.values()].some(valid)) throw new Error("Deprivation file must include derived MSOA deciles");
  };

  function rowsForAnalysis() {
    // England only, all MSOAs, with the same country selections as the main map.
    // Geographic/top-N map filters are deliberately not applied to the decile analysis.
    return state.nationalSummary.filter(r => valid(imd.get(String(r.code))));
  }
  function aggregate() {
    const groups = Array.from({length:10},(_,i)=>({decile:i+1,msoas:0,population:0,cases:0,lower:0,upper:0,scoreSum:0}));
    const rows = rowsForAnalysis();
    for (const r of rows) {
      const d = imd.get(String(r.code));
      const g = groups[d.imd_msoa_decile_derived-1];
      g.msoas++;
      g.population += r.population;
      g.cases += r.expectedCases;
      g.scoreSum += d.imd_mean_score;
      // Existing Polaris add-on computes MSOA lower/upper bounds.
      g.lower += Number.isFinite(r.lowerCases) ? r.lowerCases : r.expectedCases;
      g.upper += Number.isFinite(r.upperCases) ? r.upperCases : r.expectedCases;
    }
    lastSummary = groups;
    return groups;
  }
  function total(groups,key) {return groups.reduce((sum,g)=>sum+g[key],0);}
  function el(id) {return document.getElementById(id);}
  function refresh() {
    if (!state.dataLoaded || !el("deprivation")?.classList.contains("active")) return;
    const groups = aggregate();
    const totalCases = total(groups,"cases");
    const deprivedCases = groups[0].cases + groups[1].cases;
    const top20Share = totalCases ? deprivedCases/totalCases*100 : 0;
    const totalMsoas = total(groups,"msoas");
    const rate = total(groups,"population") ? totalCases/total(groups,"population")*1000 : 0;
    el("dep-msoas").textContent = fmt(totalMsoas);
    el("dep-cases").textContent = fmt(totalCases);
    el("dep-share").textContent = `${fmt(top20Share)}%`;
    el("dep-rate").textContent = fmt(rate);
    const tbody = el("dep-table-body");
    tbody.replaceChildren();
    for (const g of groups) {
      const tr = document.createElement("tr");
      const values = [g.decile,g.msoas,g.population,g.cases,g.lower,g.upper,g.population?1000*g.cases/g.population:null,g.msoas?g.cases/g.msoas:null];
      values.forEach((value,i) => {
        const td = document.createElement("td");
        td.textContent = i===0 ? `${value}${value===1?" (most deprived)":value===10?" (least deprived)":""}` : fmt(value);
        if (i>0) td.className="numeric";
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    }
    renderChart(groups);
    if (map) drawMap();
  }
  function renderChart(groups) {
    const metric = el("dep-chart-metric").value;
    const rate = metric==="rate";
    const vals = groups.map(g=>rate?(g.population?g.cases/g.population*1000:0):g.cases);
    const maximum = Math.max(1,...vals);
    const wrap = el("dep-chart");
    wrap.replaceChildren();
    const legend = document.createElement("p");
    legend.className="help-text";
    legend.textContent=rate ? "Expected CHB cases per 1,000 included residents. Interval bars are bounds-based scenarios." : "Total expected CHB cases. Interval bars are bounds-based scenarios.";
    wrap.appendChild(legend);
    groups.forEach((g,i)=>{
      const row=document.createElement("div");row.className="dep-chart-row";
      const label=document.createElement("span");label.textContent=String(g.decile);label.className="dep-chart-label";
      const track=document.createElement("div");track.className="dep-chart-track";
      const bar=document.createElement("div");bar.className="dep-chart-bar";bar.style.width=`${vals[i]/maximum*100}%`;
      bar.style.background=colour[i];
      const low=rate?(g.population?g.lower/g.population*1000:0):g.lower;
      const high=rate?(g.population?g.upper/g.population*1000:0):g.upper;
      bar.title=`Decile ${g.decile}: ${fmt(vals[i])} (${fmt(low)}–${fmt(high)})`;
      track.appendChild(bar);
      const value=document.createElement("span");value.className="dep-chart-value";
      value.textContent=`${fmt(vals[i])} (${fmt(low)}–${fmt(high)})`;
      row.append(label,track,value);wrap.appendChild(row);
    });
  }
  function getMapRow(code) {return state.nationalSummary.find(r=>String(r.code)===code);}
  function drawMap() {
    if (!polygons) return;
    const rows = rowsForAnalysis();
    const q = threshold(rows);
    const lookup = new Map(rows.map(r=>[String(r.code),r]));
    polygons.eachLayer(layer=>{
      const code=String(layer.feature?.properties?.msoa21_code);
      const row=lookup.get(code),d=imd.get(code);
      let fill="#bdbdbd";
      if (row && valid(d)) {
        if (mapMode==="decile") fill=colour[d.imd_msoa_decile_derived-1];
        else {
          const hbv=row.expectedCases>=q;
          const deprivation=d.imd_msoa_decile_derived<=2;
          fill=combo[hbv&&deprivation?3:hbv?1:deprivation?2:0];
        }
      }
      layer.setStyle({fillColor:fill,fillOpacity:.8,color:"#fff",weight:.1});
      if (row && valid(d)) {
        const text=`<strong>${escapeHtml(row.name)}</strong><br>Derived MSOA IMD decile: ${d.imd_msoa_decile_derived}<br>Expected CHB cases: ${fmt(row.expectedCases)}<br>Lower UI scenario: ${fmt(row.lowerCases)}<br>Upper UI scenario: ${fmt(row.upperCases)}<br>% in most deprived 20% of LSOAs: ${fmt(d.imd_bottom20_pct)}%`;
        layer.bindTooltip(text,{sticky:true});
      } else layer.unbindTooltip();
    });
    const legend=el("dep-map-legend");legend.replaceChildren();
    const items=mapMode==="decile"?colour.map((c,i)=>[c,`Decile ${i+1}`]):[[combo[0],"Neither"],[combo[1],"Higher CHB only"],[combo[2],"Higher deprivation only"],[combo[3],"Both"]];
    for (const [c,text] of items) {
      const item=document.createElement("span");item.className="dep-legend-item";
      const swatch=document.createElement("i");swatch.style.background=c;
      item.append(swatch,document.createTextNode(text));legend.appendChild(item);
    }
    const grey=document.createElement("span");grey.textContent="Grey: Wales or unavailable";legend.appendChild(grey);
    el("dep-map-caption").textContent=mapMode==="decile" ? "Derived decile 1 = most deprived 10% of English MSOAs." : `Higher CHB = top 25% of English MSOAs by expected cases (≥ ${fmt(q)}), among the current country selection. Higher deprivation = derived deciles 1–2.`;
  }
  function initMap() {
    if (map) {setTimeout(()=>map.invalidateSize(),120);return;}
    if (!state.geojson || !el("dep-map")) return;
    map=L.map("dep-map",{minZoom:5,maxZoom:14,preferCanvas:true});
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",{
      maxZoom:14,noWrap:true,attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>'
    }).addTo(map);
    map.fitBounds([[49,-11],[61,3]]);
    polygons=L.geoJSON(state.geojson,{smoothFactor:1.5,style:{fillColor:"#bdbdbd",fillOpacity:.8,color:"#fff",weight:.1}}).addTo(map);
    drawMap();setTimeout(()=>map.invalidateSize(),120);
  }
  function csvEscape(v) {return `"${String(v??"").replaceAll('"','""')}"`;}
  function download() {
    const headers=["IMD decile (derived)","MSOAs","Included population","Expected CHB cases","Lower UI scenario","Upper UI scenario","Cases per 1,000 included","Cases per MSOA"];
    const lines=[headers,...lastSummary.map(g=>[g.decile,g.msoas,g.population,g.cases,g.lower,g.upper,g.population?g.cases/g.population*1000:"",g.msoas?g.cases/g.msoas:""])];
    const blob=new Blob([lines.map(row=>row.map(csvEscape).join(",")).join("\r\n")],{type:"text/csv;charset=utf-8"});
    const url=URL.createObjectURL(blob);const a=document.createElement("a");a.href=url;a.download="HepBMap_IMD2025_CHB_by_decile.csv";
    document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  updateAllOutputs = function updateWithDeprivation() {
    originalUpdate();
    refresh();
  };
  document.addEventListener("DOMContentLoaded",()=>{
    el("dep-chart-metric")?.addEventListener("change",refresh);
    el("dep-map-mode")?.addEventListener("change",event=>{mapMode=event.target.value;drawMap();});
    el("dep-download")?.addEventListener("click",download);
    document.querySelector('[data-tab="deprivation"]')?.addEventListener("click",()=>{
      if (!state.dataLoaded) return;
      refresh();initMap();
    });
  });
})();
