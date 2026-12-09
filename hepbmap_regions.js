"use strict";
/* HepBMap regional analysis: 2021 region boundaries, modelled CHB scenario bounds,
   and approximate population-weighted driving-time access. */
(function () {
  const FILES = {
    regions: "data/england_regions.geojson?v=3",
    lookup: "data/la_to_region.json?v=4",
    polaris: "hepbmap_polaris_2022.json?v=2"
  };
  let map, polygons, regionsGeo, laLookup, polaris;
  let rows = [], selectedRegion = null, metric = "expectedCases", minutes = 30;
  let calculating = false, loaded = false, signature = "", warning = "";
  let accessStatus = "Not calculated";
  const accessCache = new Map();
  const $ = id => document.getElementById(id);
  const number = n => Number.isFinite(n) ? Math.round(n).toLocaleString("en-GB") : "Unavailable";
  const fixed = n => Number.isFinite(n) ? n.toLocaleString("en-GB", {minimumFractionDigits:2, maximumFractionDigits:2}) : "Unavailable";
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  async function json(path) {
    const res = await fetch(path, {cache:"no-store"});
    if (!res.ok) throw Error(`${path}: HTTP ${res.status}`);
    const text = await res.text();
    if (!text.trim()) throw Error(`${path} is empty`);
    return JSON.parse(text);
  }
  const modelReady = () => typeof state !== "undefined" && state.dataLoaded && Array.isArray(state.nationalSummary) && state.nationalSummary.length > 0;
  const selectionKey = () => [...state.selectedCountries].sort().join("|");
  const regionMap = () => new Map(rows.map(r => [r.code,r]));

  function aggregate() {
    const byCode = new Map(regionsGeo.features.map(f => [f.properties.RGN21CD, {
      code:f.properties.RGN21CD, name:f.properties.RGN21NM,
      population:0, expectedCases:0, lowerCases:0, upperCases:0,
      prevalence:null, lowerPrevalence:null, upperPrevalence:null, msoas:0,
      access:null, accessCovered:null
    }]));
    const polarisByCountry = new Map(polaris.map(r => [String(r.COB), r]));
    const missing = new Set(), missingBounds = new Set();
    for (const msoa of state.nationalSummary) {
      const mapping = laLookup[msoa.laCode];
      if (!mapping) { if (!String(msoa.laCode).startsWith("W")) missing.add(msoa.laCode); continue; }
      const region = byCode.get(mapping.regionCode);
      if (!region) { missing.add(msoa.laCode); continue; }
      region.population += msoa.population;
      region.expectedCases += msoa.expectedCases;
      region.msoas++;
      // Use the same selected country-of-birth population as app.js, and Polaris
      // lower/upper prevalence values as coherent low/high scenarios.
      for (const contribution of msoa.contributions || []) {
        const bounds = polarisByCountry.get(contribution.country);
        const pop = Number(contribution.population);
        if (!bounds || !Number.isFinite(Number(bounds.lower)) || bounds.lower === null ||
            !Number.isFinite(Number(bounds.upper)) || bounds.upper === null) {
          const noUsablePolaris = new Set([   "Africa not otherwise specified",   "Other North America",   "Other Australasia" ]);  if (   contribution.expectedCases > 0 &&   !noUsablePolaris.has(contribution.country) ) {   missingBounds.add(contribution.country); }
          continue;
        }
        region.lowerCases += pop * Number(bounds.lower) / 100;
        region.upperCases += pop * Number(bounds.upper) / 100;
      }
    }
    warning = missing.size ? `Unmatched English Local Authority codes: ${[...missing].join(", ")}. Regional estimates are incomplete.` : "";
    if ([...byCode.values()].some(r => !r.msoas)) warning += " One or more regions have no assigned MSOAs.";
    if (missingBounds.size) warning += ` Missing Polaris bounds for modelled countries: ${[...missingBounds].join(", ")}.`;
    rows = [...byCode.values()].map(r => ({...r,
      prevalence:r.population ? 100*r.expectedCases/r.population : null,
      lowerPrevalence:r.population ? 100*r.lowerCases/r.population : null,
      upperPrevalence:r.population ? 100*r.upperCases/r.population : null
    }));
    if (signature && signature !== selectionKey()) {
      accessCache.clear(); accessStatus = "Not calculated";
    }
    signature = selectionKey();
  }

  // Approximation: each MSOA's full included population is assigned to its
  // geographical bounding-box centre, rather than split by residential geography.
  function bbox(coords, b = [Infinity,Infinity,-Infinity,-Infinity]) {
    if (typeof coords[0] === "number") {
      b[0]=Math.min(b[0],coords[0]); b[1]=Math.min(b[1],coords[1]);
      b[2]=Math.max(b[2],coords[0]); b[3]=Math.max(b[3],coords[1]);
    } else for (const part of coords) bbox(part,b);
    return b;
  }
  function inRing(p, ring) {
    let inside = false;
    for (let i=0,j=ring.length-1;i<ring.length;j=i++) {
      const a=ring[i], b=ring[j];
      if ((a[1]>p[1]) !== (b[1]>p[1]) && p[0] < (b[0]-a[0])*(p[1]-a[1])/(b[1]-a[1])+a[0]) inside=!inside;
    }
    return inside;
  }
  function coveragePolygons(data) {
    const result=[];
    for (const f of data.features || []) {
      const g=f.geometry;
      if (!g) continue;
      const parts=g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : [];
      for (const rings of parts) result.push({rings, box:bbox(rings)});
    }
    if (!result.length) throw Error("No coverage polygons in the isochrone file.");
    if (Math.abs(result[0].box[0])>180 || Math.abs(result[0].box[1])>90) throw Error("Coverage polygons are not in longitude/latitude.");
    return result;
  }
  function covered(point, areas) {
    return areas.some(a => point[0]>=a.box[0] && point[0]<=a.box[2] && point[1]>=a.box[1] && point[1]<=a.box[3] &&
      inRing(point,a.rings[0]) && !a.rings.slice(1).some(hole => inRing(point,hole)));
  }
  function applyAccess(results) {
    for (const r of rows) {
      const x=results.get(r.code);
      r.access = x && x.population>0 ? 100*x.covered/x.population : null;
      r.accessCovered = x?.covered ?? null;
    }
    accessStatus="ready";
    cards(); table(); paint();
  }
  async function calculateAccess() {
    if (accessCache.has(minutes)) {applyAccess(accessCache.get(minutes)); return;}
    accessStatus=`Calculating ${minutes}-minute accessibility...`;
    if ($("regional-access")) $("regional-access").textContent=accessStatus;
    const areas=coveragePolygons(await json(`ae_bbv_coverage/covered_${minutes}min.geojson?v=2`));
    if (!state.geojson?.features?.length) throw Error("MSOA boundaries not available.");
    const msoaRows=new Map(state.nationalSummary.map(r=>[r.code,r]));
    const results=new Map(rows.map(r=>[r.code,{population:0,covered:0,count:0}]));
    let unmatched=0;
    for (const feature of state.geojson.features) {
      const row=msoaRows.get(feature.properties?.msoa21_code);
      if (!row || !feature.geometry) continue;
      const region=laLookup[row.laCode]?.regionCode;
      if (!results.has(region)) {if (!String(row.laCode).startsWith("W")) unmatched++; continue;}
      const box=bbox(feature.geometry.coordinates);
      const point=[(box[0]+box[2])/2,(box[1]+box[3])/2];
      const result=results.get(region);
      result.population+=row.population; result.count++;
      if (covered(point,areas)) result.covered+=row.population;
    }
    if (unmatched || [...results.values()].some(r=>!r.count)) throw Error("Incomplete regional MSOA assignment for accessibility.");
    accessCache.set(minutes,results);
    applyAccess(results);
  }
  async function refreshAccess() {
    try {await calculateAccess();}
    catch (err) {
      console.error("Regional accessibility:",err);
      accessStatus=`Unavailable: ${err.message}`;
      if ($("regional-access")) $("regional-access").textContent="Unavailable";
      table();
    }
  }

  const metricValue = r => r[metric];
  const metricLabel = () => ({expectedCases:"Estimated CHB cases",prevalence:"Estimated CHB prevalence (%)",access:`${minutes}-minute BBV A&E access (%)`})[metric];
  function colour(value) {
    const values=rows.map(metricValue).filter(Number.isFinite);
    if (!Number.isFinite(value) || !values.length) return "#cccccc";
    const min=Math.min(...values),max=Math.max(...values);
    const palette=["#ffffcc","#ffeda0","#fed976","#feb24c","#fd8d3c","#f03b20","#bd0026"];
    return palette[Math.min(palette.length-1,Math.floor((max===min ? 1 : (value-min)/(max-min))*palette.length))];
  }
  function popup(r) {
    return `<strong>${esc(r.name)}</strong><br>Estimated CHB cases: <strong>${number(r.expectedCases)}</strong>`+
      `<br>Uncertainty interval (lower): ${number(r.lowerCases)}<br>Uncertainty interval (upper): ${number(r.upperCases)}`+
      `<br>Included population: ${number(r.population)}`+
      `<br>Prevalence: ${fixed(r.prevalence)}% (lower ${fixed(r.lowerPrevalence)}%, upper ${fixed(r.upperPrevalence)}%)`+
      `<br>MSOAs: ${number(r.msoas)}`+
      `<br>${minutes}-minute BBV A&E access (MSOA point approximation): ${Number.isFinite(r.access) ? fixed(r.access)+"%" : "Not calculated"}`;
  }
  function paint() {
    if (!polygons) return;
    const byCode=regionMap();
    polygons.eachLayer(polygon=>{
      const code=polygon.feature.properties.RGN21CD, r=byCode.get(code);
      polygon.setStyle({fillColor:r?colour(metricValue(r)):"#ccc",fillOpacity:.75,
        color:code===selectedRegion?"#102a43":"#ffffff",weight:code===selectedRegion?5:1.5,opacity:1});
      if (r) {
        polygon.bindTooltip(`${esc(r.name)}: ${metric==="expectedCases"?number(r.expectedCases):fixed(metricValue(r))+"%"}`,{sticky:true});
        polygon.bindPopup(popup(r));
      }
      if (code===selectedRegion) polygon.bringToFront();
    });
    const values=rows.map(metricValue).filter(Number.isFinite);
    if ($("regional-scale")) $("regional-scale").textContent=values.length ? `${metricLabel()}: ${metric==="expectedCases"?number(Math.min(...values))+" to "+number(Math.max(...values)):fixed(Math.min(...values))+"% to "+fixed(Math.max(...values))+"%"}` : "No values available";
  }
  function cards() {
    if (warning) {
      for (const id of ["regional-cases","regional-prevalence"]) if ($(id)) $(id).textContent="Incomplete";
      if ($("regional-access")) $("regional-access").textContent="Not yet calculated";
      return;
    }
    const population=rows.reduce((n,r)=>n+r.population,0);
    const cases=rows.reduce((n,r)=>n+r.expectedCases,0);
    const lower=rows.reduce((n,r)=>n+r.lowerCases,0);
    const upper=rows.reduce((n,r)=>n+r.upperCases,0);
    if ($("regional-cases")) $("regional-cases").textContent=`${number(cases)} (${number(lower)}–${number(upper)})`;
    if ($("regional-prevalence")) $("regional-prevalence").textContent=population>0 ? `${fixed(100*cases/population)}% (${fixed(100*lower/population)}–${fixed(100*upper/population)}%)` : "Unavailable";
    const coveredPop=rows.reduce((n,r)=>n+(r.accessCovered||0),0);
    if ($("regional-access")) $("regional-access").textContent=accessStatus==="ready" && population>0 ? `${fixed(100*coveredPop/population)}% (${minutes} min)` : accessStatus;
  }
  function selectRegion(code) {
    selectedRegion=code; paint();
    $("regional-table")?.querySelectorAll("tr[data-region-code]").forEach(tr=>tr.classList.toggle("regional-selected",tr.dataset.regionCode===code));
    polygons?.eachLayer(p=>{if(p.feature.properties.RGN21CD===code){p.bringToFront();p.openPopup();}});
  }
  function table() {
    const host=$("regional-table"); if(!host)return;
    if (!$("regional-table-styles")) {
      const style=document.createElement("style"); style.id="regional-table-styles";
      style.textContent=`#regional-results-table{width:100%;border-collapse:collapse}#regional-results-table th,#regional-results-table td{padding:10px 12px;border-bottom:1px solid #d6dce3;text-align:right!important;vertical-align:middle;font-variant-numeric:tabular-nums}#regional-results-table th:first-child,#regional-results-table td:first-child{text-align:left!important}#regional-results-table thead th{font-weight:700;white-space:normal}#regional-results-table tbody tr:nth-child(even){background:rgba(128,128,128,.07)}#regional-results-table tbody tr.regional-selected{background:#fff0b3;font-weight:700}`;
      document.head.appendChild(style);
    }
    const sorted=rows.slice().sort((a,b)=>b.expectedCases-a.expectedCases);
    host.innerHTML=(warning?`<p role="alert" style="color:#9b1c1c;font-weight:600">${esc(warning)}</p>`:"")+
      `<div style="overflow-x:auto"><table id="regional-results-table"><thead><tr><th>Region</th><th>MSOAs</th><th>Included population</th><th>Estimated CHB cases</th><th>Uncertainty interval (lower)</th><th>Uncertainty interval (upper)</th><th>Prevalence (%)</th><th>${minutes}-min BBV access (%)</th></tr></thead><tbody>`+
      sorted.map(r=>`<tr data-region-code="${esc(r.code)}" class="${r.code===selectedRegion?"regional-selected":""}"><td>${esc(r.name)}</td><td>${number(r.msoas)}</td><td>${number(r.population)}</td><td>${number(r.expectedCases)}</td><td>${number(r.lowerCases)}</td><td>${number(r.upperCases)}</td><td>${fixed(r.prevalence)}</td><td>${Number.isFinite(r.access)?fixed(r.access):"Pending"}</td></tr>`).join("")+
      `</tbody></table></div><p style="font-size:.85rem;margin-top:8px">Uncertainty interval limits are calculated by aggregating Polaris lower and upper prevalence scenarios; they are not formal regional confidence intervals. Prevalence uses the population included in the HepBMap model. Driving-time accessibility is a population-weighted MSOA bounding-box-centre approximation, not exact residential coverage.</p>`;
    host.querySelectorAll("tr[data-region-code]").forEach(tr=>{tr.style.cursor="pointer";tr.addEventListener("click",()=>selectRegion(tr.dataset.regionCode));});
  }
  function download() {
    if (warning) {alert("Regional estimates are incomplete; please resolve the displayed warning first.");return;}
    const headers=["Region","Region code","MSOAs","Included population","Estimated CHB cases","Uncertainty interval (lower)","Uncertainty interval (upper)","Lower prevalence (%)","Central prevalence (%)","Upper prevalence (%)",`${minutes}-minute BBV A&E access (%)`,"Accessibility method"];
    const quote=v=>`"${String(v??"").replace(/"/g,'""')}"`;
    const data=rows.slice().sort((a,b)=>b.expectedCases-a.expectedCases).map(r=>[r.name,r.code,r.msoas,r.population,r.expectedCases,r.lowerCases,r.upperCases,r.lowerPrevalence,r.prevalence,r.upperPrevalence,r.access,"Population-weighted MSOA bounding-box-centre approximation"]);
    const blob=new Blob([[headers,...data].map(line=>line.map(quote).join(",")).join("\r\n")],{type:"text/csv;charset=utf-8"});
    const url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download="HepBMap_regional_CHB_estimates.csv";
    document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  function controls() {
    const host=$("regional-map");if(!host||$("regional-metric"))return;
    const div=document.createElement("div");div.style.margin="12px 0";
    div.innerHTML=`<label for="regional-metric">Colour regions by: </label><select id="regional-metric"><option value="expectedCases">Estimated CHB cases</option><option value="prevalence">Estimated CHB prevalence (%)</option><option value="access">BBV A&E driving-time access (%)</option></select> <label for="regional-minutes">Drive time:</label> <select id="regional-minutes"><option>15</option><option selected>30</option><option>45</option><option>60</option></select> <button type="button" id="regional-download">Download regional CSV</button><div id="regional-scale" aria-live="polite" style="margin-top:8px;font-size:.9rem"></div>`;
    host.parentNode.insertBefore(div,host);
    $("regional-metric").addEventListener("change",e=>{metric=e.target.value;paint();});
    $("regional-download").addEventListener("click",download);
    $("regional-minutes").addEventListener("change",async e=>{minutes=Number(e.target.value);rows.forEach(r=>{r.access=null;r.accessCovered=null;});await refreshAccess();paint();});
  }
  function createMap() {
    const host=$("regional-map");if(!host)throw Error("#regional-map missing");
    map=L.map(host,{minZoom:3,maxZoom:12,zoomSnap:.5,preferCanvas:true});
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",{maxZoom:19,attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>'}).addTo(map);
    polygons=L.geoJSON(regionsGeo,{style:{fillColor:"#ccc",fillOpacity:.75,color:"#fff",weight:1.5},onEachFeature(f,p){p.on("click",()=>selectRegion(f.properties.RGN21CD));}}).addTo(map);
    map.invalidateSize();map.fitBounds(polygons.getBounds(),{padding:[20,20]});
  }
  function error(err) {
    console.error("Regional analysis:",err);
    for(const id of ["regional-cases","regional-prevalence","regional-access"])if($(id))$(id).textContent="Unavailable";
    if($("regional-table"))$("regional-table").textContent=`Regional data could not be calculated: ${err.message}`;
  }
  async function open() {
    if(calculating)return;calculating=true;
    try {
      if(!regionsGeo) {
        regionsGeo=await json(FILES.regions);
        if(regionsGeo.type!=="FeatureCollection"||regionsGeo.features.length!==9)throw Error("Expected nine region boundaries");
      }
      if(!map)createMap(); // Map remains visible even if model or lookup fails.
      if(!laLookup)laLookup=await json(FILES.lookup);
      if(!modelReady())throw Error("MSOA estimates not ready yet");
      if(!polaris) {
        polaris=await json(FILES.polaris);
        if(!Array.isArray(polaris))throw Error("Polaris data must be an array");
      }
      if(!loaded||signature!==selectionKey())aggregate();
      controls();paint();cards();table();loaded=true;
      if(accessStatus!=="ready")await refreshAccess();
    }catch(err){error(err);}
    finally{if(map&&polygons)setTimeout(()=>{map.invalidateSize();map.fitBounds(polygons.getBounds(),{padding:[20,20]});},150);calculating=false;}
  }
  document.addEventListener("DOMContentLoaded",()=>{
    const tab=document.querySelector('.tab-button[data-tab="regions"]');
    if(tab)tab.addEventListener("click",()=>setTimeout(open,60));
    if($("regions")?.classList.contains("active"))setTimeout(open,500);
  });
})();
