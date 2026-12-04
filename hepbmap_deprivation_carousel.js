"use strict";
/* Dedicated deprivation analytics, loaded after app.js, Polaris and IMD add-ons. */
(() => {
  const originalLoad = loadData;
  const originalUpdate = updateAllOutputs;
  let imd = new Map();
  let map = null, polygons = null, mapMode = "decile";
  let lastSummary = [];
  let chartIndex = 0;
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
  const chartModes = [
    {title:"CHB rate by deprivation decile",type:"rate",x:"Derived IMD decile",y:"Expected cases per 1,000 included residents"},
    {title:"Total CHB burden by deprivation decile",type:"cases",x:"Derived IMD decile",y:"Expected CHB cases"},
    {title:"Average expected cases per MSOA",type:"average",x:"Derived IMD decile",y:"Expected cases per MSOA"},
    {title:"CHB rate across the full deprivation ranking",type:"rank",x:"Derived MSOA rank percentile (most to least deprived)",y:"Expected cases per 1,000 included residents"},
    {title:"Distribution of expected CHB burden",type:"share",x:"Derived IMD decile",y:"Percentage of total expected cases"}
  ];
  function rankGroups() {
    const rows=rowsForAnalysis().map(row=>({row,d:imd.get(String(row.code))}))
      .sort((a,b)=>a.d.imd_msoa_rank_derived-b.d.imd_msoa_rank_derived);
    const count=Math.min(100,rows.length); // 100 bins spanning ALL ranked MSOAs
    const result=[];
    for(let i=0;i<count;i++) {
      const part=rows.slice(Math.floor(i*rows.length/count),Math.floor((i+1)*rows.length/count));
      const g={decile:i+1,msoas:part.length,population:0,cases:0,lower:0,upper:0,rankStart:part[0]?.d.imd_msoa_rank_derived,rankEnd:part[part.length-1]?.d.imd_msoa_rank_derived};
      for(const {row} of part) {
        g.population+=row.population;g.cases+=row.expectedCases;
        g.lower+=Number.isFinite(row.lowerCases)?row.lowerCases:row.expectedCases;
        g.upper+=Number.isFinite(row.upperCases)?row.upperCases:row.expectedCases;
      }
      result.push(g);
    }
    return result;
  }
  function chartValues(g,type,totalCases) {
    const divisor=type==="rate"||type==="rank" ? g.population/1000 : type==="average" ? g.msoas : type==="share" ? totalCases/100 : 1;
    const factor=divisor>0?1/divisor:0;
    return {central:g.cases*factor,lower:g.lower*factor,upper:g.upper*factor};
  }
  function renderChart(groups) {
    const mode=chartModes[chartIndex];
    el("dep-carousel-title").textContent=mode.title;
    el("dep-carousel-count").textContent=`${chartIndex+1} / ${chartModes.length}`;
    const wrap=el("dep-chart");wrap.replaceChildren();
    const data=mode.type==="rank"?rankGroups():groups;
    if(!data.length){wrap.textContent="No data available";return;}
    const totalCases=total(groups,"cases");
    const points=data.map(g=>({g,...chartValues(g,mode.type,totalCases)}));
    const svgNS="http://www.w3.org/2000/svg";
    const W=760,H=290,L=68,R=22,T=20,B=54;
    const PW=W-L-R,PH=H-T-B;
    const vals=points.flatMap(p=>[p.central,p.lower,p.upper]).filter(Number.isFinite);
    const rawMin=Math.min(...vals),rawMax=Math.max(...vals);
    const centralMin=Math.min(...points.map(p=>p.central));
    const centralMax=Math.max(...points.map(p=>p.central));
    // Zoom the rate/average charts to the actual range instead of forcing zero.
    const zoomed=["rate","average","rank"].includes(mode.type);
    const spread=Math.max((zoomed?centralMax-centralMin:rawMax-rawMin),Math.abs(centralMax)*.01,.001);
    const minY=zoomed?Math.max(0,centralMin-spread*.22):0;
    const maxY=(zoomed?centralMax:rawMax)+spread*.22;
    const denom=Math.max(.00001,maxY-minY);
    const x=i=>L+(points.length===1?PW/2:i*PW/(points.length-1));
    const y=v=>T+PH-(Math.max(minY,Math.min(maxY,v))-minY)/denom*PH;
    const svg=document.createElementNS(svgNS,"svg");
    svg.setAttribute("viewBox",`0 0 ${W} ${H}`);
    svg.setAttribute("role","img");
    svg.setAttribute("aria-label",mode.title);
    svg.style.cssText="width:100%;height:auto;display:block";
    const make=(tag,attrs={},text,parent=svg)=>{
      const n=document.createElementNS(svgNS,tag);
      for(const [k,v] of Object.entries(attrs))n.setAttribute(k,String(v));
      if(text!==undefined)n.textContent=text;
      parent.appendChild(n);return n;
    };
    for(let i=0;i<=4;i++){
      const v=minY+(maxY-minY)*i/4,py=y(v);
      make("line",{x1:L,y1:py,x2:W-R,y2:py,stroke:"#e2e8f0"});
      make("text",{x:L-8,y:py+4,"text-anchor":"end","font-size":11,fill:"#475569"},fmt(v));
    }
    make("line",{x1:L,y1:T,x2:L,y2:T+PH,stroke:"#475569"});
    make("line",{x1:L,y1:T+PH,x2:W-R,y2:T+PH,stroke:"#475569"});
    const step=points.length>20?10:1;
    points.forEach((p,i)=>{
      if(i%step!==0&&i!==points.length-1)return;
      make("text",{x:x(i),y:T+PH+18,"text-anchor":"middle","font-size":10,fill:"#475569"},String(p.g.decile));
    });
    make("text",{x:L+PW/2,y:H-5,"text-anchor":"middle","font-size":12,fill:"#334155"},mode.x);
    const path=points.map((p,i)=>`${x(i)},${y(p.central)}`).join(" ");
    if(mode.type==="share"){
      // Actual histogram for distribution of expected cases.
      const barWidth=PW/points.length*.65;
      points.forEach((p,i)=>make("rect",{x:x(i)-barWidth/2,y:y(p.central),width:barWidth,height:Math.max(0,y(minY)-y(p.central)),fill:"#6366f1",opacity:.85}));
    }else{
      const polygon=points.map((p,i)=>`${x(i)},${y(p.upper)}`).join(" ")+" "+points.slice().reverse().map((p,j)=>`${x(points.length-1-j)},${y(p.lower)}`).join(" ");
      make("polygon",{points:polygon,fill:"#818cf8","fill-opacity":.20});
      make("polyline",{points:path,fill:"none",stroke:"#4338ca","stroke-width":2.4,"stroke-linejoin":"round"});
    }
    const shell=document.createElement("div");
    shell.style.cssText="position:relative;max-width:780px;margin:0 auto";
    const tip=document.createElement("div");
    tip.className="dep-floating-tip";
    tip.style.cssText="display:none;position:absolute;z-index:5;pointer-events:none;background:#fff;color:#172033;border:1px solid #a5b4fc;border-radius:8px;box-shadow:0 4px 16px #0002;padding:9px 11px;font-size:12px;line-height:1.5;max-width:220px;min-width:150px";
    const describe=p=>`${mode.type==="rank"?`Rank group ${p.g.decile} (MSOA ranks ${p.g.rankStart}–${p.g.rankEnd})`:`IMD decile ${p.g.decile}`}
Central: ${fmt(p.central)}
Lower: ${fmt(p.lower)}
Upper: ${fmt(p.upper)}
Expected cases: ${fmt(p.g.cases)}
MSOAs: ${p.g.msoas}`;
    const show=(p,i)=>{
      tip.textContent=describe(p);
      tip.style.whiteSpace="pre-line";
      tip.style.display="block";
      // Position adjacent to the actual plotted point, within the chart.
      const px=x(i)/W*100;
      tip.style.left=`${Math.min(70,Math.max(5,px))}%`;
      tip.style.top=`${Math.max(0,y(p.central)/H*100-24)}%`;
    };
    points.forEach((p,i)=>{
      const dot=make("circle",{cx:x(i),cy:y(p.central),r:points.length>20?3:4.5,fill:"#4338ca",stroke:"#fff","stroke-width":1,tabindex:0,role:"button","aria-label":describe(p).replaceAll("\n",", ")});
      dot.addEventListener("mouseenter",()=>show(p,i));
      dot.addEventListener("focus",()=>show(p,i));
      dot.addEventListener("mouseleave",()=>tip.style.display="none");
      dot.addEventListener("blur",()=>tip.style.display="none");
    });
    shell.append(svg,tip);wrap.appendChild(shell);
    const note=document.createElement("p");note.className="help-text";
    note.textContent=mode.type==="rank"?"All ranked English MSOAs are included, aggregated into 100 consecutive rank-percentile groups. Hover to see the actual rank span.":"Hover or focus each point for estimates. The y-axis is zoomed for clarity where appropriate; uncertainty bands may be clipped. Bounds are scenarios, not a formally propagated 95% uncertainty interval.";
    wrap.appendChild(note);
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
    el("dep-carousel-prev")?.addEventListener("click",()=>{chartIndex=(chartIndex+chartModes.length-1)%chartModes.length;renderChart(lastSummary);});
    el("dep-carousel-next")?.addEventListener("click",()=>{chartIndex=(chartIndex+1)%chartModes.length;renderChart(lastSummary);});
    el("dep-map-mode")?.addEventListener("change",event=>{mapMode=event.target.value;drawMap();});
    el("dep-download")?.addEventListener("click",download);
    document.querySelector('[data-tab="deprivation"]')?.addEventListener("click",()=>{
      if (!state.dataLoaded) return;
      refresh();initMap();
    });
  });
})();
