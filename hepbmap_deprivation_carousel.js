"use strict";
/* Dedicated deprivation analytics, loaded after app.js, Polaris and IMD add-ons. */
(() => {
  const originalLoad = loadData;
  const originalUpdate = updateAllOutputs;
  let imd = new Map();
  let map = null, polygons = null, mapMode = "decile";
  let lastSummary = [];
  let chartIndex = 0;
  let scatterView = null;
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
    {title:"CHB rate by deprivation",type:"rate",x:"Derived IMD decile",y:"Expected cases per 1,000 included residents"},
    {title:"Total CHB burden by deprivation",type:"cases",x:"Derived IMD decile",y:"Expected CHB cases"},
    {title:"MSOA-level CHB rate distributions",type:"box",x:"Derived IMD decile",y:"Expected cases per 1,000 included residents"},
    {title:"MSOA-level burden and deprivation",type:"scatter",x:"Population-weighted IMD score",y:"Expected cases per 1,000 included residents"},
    {title:"Cumulative CHB burden by deprivation",type:"concentration",x:"Cumulative percentage of English MSOAs, most to least deprived",y:"Cumulative percentage of expected CHB cases"},
    {title:"CHB rate across the full deprivation ranking",type:"rank",x:"MSOA deprivation rank percentile",y:"Expected cases per 1,000 included residents"}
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
    const svgNS="http://www.w3.org/2000/svg";
    const W=760,H=310,L=72,R=24,T=22,B=57,PW=W-L-R,PH=H-T-B;
    const svg=document.createElementNS(svgNS,"svg");
    svg.setAttribute("viewBox",`0 0 ${W} ${H}`);
    svg.setAttribute("role","img");svg.setAttribute("aria-label",mode.title);
    svg.style.cssText="width:100%;height:auto;display:block";
    const shell=document.createElement("div");shell.style.cssText="position:relative;max-width:780px;margin:auto";
    const tip=document.createElement("div");
    tip.className="dep-floating-tip";
    tip.style.cssText="display:none;position:absolute;z-index:5;pointer-events:none;background:#fff;color:#172033;border:1px solid #a5b4fc;border-radius:8px;box-shadow:0 4px 16px #0002;padding:9px 11px;font-size:12px;line-height:1.5;max-width:230px;white-space:pre-line";
    const make=(tag,attrs={},text,parent=svg)=>{
      const node=document.createElementNS(svgNS,tag);
      for(const [k,v] of Object.entries(attrs))node.setAttribute(k,String(v));
      if(text!==undefined)node.textContent=text;
      parent.appendChild(node);return node;
    };
    function popup(text,px,py){
      tip.textContent=text;tip.style.display="block";
      tip.style.left=`${Math.min(70,Math.max(2,px/W*100))}%`;
      tip.style.top=`${Math.max(0,py/H*100-25)}%`;
    }
    function interactive(node,text,px,py){
      node.setAttribute("tabindex","0");node.setAttribute("role","button");
      node.setAttribute("aria-label",text.replaceAll("\n",", "));
      node.addEventListener("mouseenter",()=>popup(text,px,py));
      node.addEventListener("focus",()=>popup(text,px,py));
      node.addEventListener("mouseleave",()=>tip.style.display="none");
      node.addEventListener("blur",()=>tip.style.display="none");
    }
    const rows=rowsForAnalysis();
    const totalCases=total(groups,"cases");
    let points=[], xmin=0,xmax=10,ymin=0,ymax=1;
    const quantile=(values,q)=>calculateQuantile(values,q);
    if(mode.type==="box"){
      for(let d=1;d<=10;d++){
        const values=rows.filter(r=>imd.get(String(r.code))?.imd_msoa_decile_derived===d && r.population>0)
          .map(r=>r.expectedCases/r.population*1000).filter(Number.isFinite).sort((a,b)=>a-b);
        if(values.length)points.push({d,n:values.length,q1:quantile(values,.25),med:quantile(values,.5),q3:quantile(values,.75),lo:quantile(values,.05),hi:quantile(values,.95)});
      }
      xmin=.5;xmax=10.5;ymin=0;ymax=Math.max(1,...points.map(p=>p.hi))*1.08;
    }else if(mode.type==="scatter"){
      points=rows.filter(r=>r.population>0 && Number.isFinite(imd.get(String(r.code))?.imd_mean_score))
        .map(r=>({r,x:imd.get(String(r.code)).imd_mean_score,y:r.expectedCases/r.population*1000,d:imd.get(String(r.code)).imd_msoa_decile_derived}));
      xmin=Math.min(...points.map(p=>p.x));xmax=Math.max(...points.map(p=>p.x));
      // Show all points, but cap the visible Y-axis at the 99th percentile.
      const ys=points.map(p=>p.y).sort((a,b)=>a-b);
      ymax=Math.max(1,quantile(ys,.99)*1.1);
    }else if(mode.type==="concentration"){
      const ordered=rows.slice().sort((a,b)=>imd.get(String(a.code)).imd_msoa_rank_derived-imd.get(String(b.code)).imd_msoa_rank_derived);
      let cumulative=0;
      points=[{x:0,y:0,cases:0,n:0}];
      ordered.forEach((r,i)=>{cumulative+=r.expectedCases;points.push({x:(i+1)/ordered.length*100,y:totalCases>0?cumulative/totalCases*100:0,cases:cumulative,n:i+1});});
      xmin=0;xmax=100;ymin=0;ymax=100;
    }else{
      const data=mode.type==="rank"?rankGroups():groups;
      points=data.map(g=>({g,...chartValues(g,mode.type,totalCases)}));
      xmin=1;xmax=points.length;
      const vals=points.map(p=>p.central);
      const lo=Math.min(...vals),hi=Math.max(...vals),spread=Math.max(hi-lo,hi*.01,.001);
      const zoomed=mode.type!=="cases";
      ymin=zoomed?Math.max(0,lo-spread*.22):0;
      ymax=(zoomed?hi:Math.max(...points.map(p=>p.upper)))+spread*.22;
    }
    if(!points.length){wrap.textContent="No data available for this chart.";return;}
    const scatterMode = mode.type === "scatter";
    if (scatterMode) {
      if (!scatterView) scatterView = {xmin,xmax,ymin,ymax};
      ({xmin,xmax,ymin,ymax} = scatterView);
    }
    const sx=v=>L+(v-xmin)/Math.max(.00001,xmax-xmin)*PW;
    const sy=v=>T+PH-(Math.max(ymin,Math.min(ymax,v))-ymin)/Math.max(.00001,ymax-ymin)*PH;
    for(let i=0;i<=4;i++){
      const v=ymin+(ymax-ymin)*i/4,py=sy(v);
      make("line",{x1:L,y1:py,x2:W-R,y2:py,stroke:"#e2e8f0"});
      make("text",{x:L-9,y:py+4,"text-anchor":"end","font-size":11,fill:"#475569"},fmt(v));
    }
    make("line",{x1:L,y1:T,x2:L,y2:T+PH,stroke:"#475569"});
    make("line",{x1:L,y1:T+PH,x2:W-R,y2:T+PH,stroke:"#475569"});
    const ticks=mode.type==="scatter"?5:mode.type==="concentration"?5:mode.type==="rank"?10:9;
    for(let i=0;i<=ticks;i++){
      const v=xmin+(xmax-xmin)*i/ticks;
      make("text",{x:sx(v),y:T+PH+20,"text-anchor":"middle","font-size":10,fill:"#475569"},mode.type==="scatter"?fmt(v):String(Math.round(v)));
    }
    make("text",{x:L+PW/2,y:H-5,"text-anchor":"middle","font-size":11,fill:"#334155"},mode.x);
    if(mode.type==="box"){
      points.forEach(p=>{
        const x=sx(p.d),width=PW/10*.52;
        make("line",{x1:x,y1:sy(p.lo),x2:x,y2:sy(p.hi),stroke:"#4338ca","stroke-width":2});
        make("line",{x1:x-width*.25,y1:sy(p.lo),x2:x+width*.25,y2:sy(p.lo),stroke:"#4338ca"});
        make("line",{x1:x-width*.25,y1:sy(p.hi),x2:x+width*.25,y2:sy(p.hi),stroke:"#4338ca"});
        const rect=make("rect",{x:x-width/2,y:sy(p.q3),width,height:Math.max(1,sy(p.q1)-sy(p.q3)),fill:"#a5b4fc",stroke:"#4338ca"});
        make("line",{x1:x-width/2,y1:sy(p.med),x2:x+width/2,y2:sy(p.med),stroke:"#312e81","stroke-width":3});
        interactive(rect,`IMD decile ${p.d}\nMSOAs with nonzero population: ${p.n}\nMedian: ${fmt(p.med)} per 1,000\nIQR: ${fmt(p.q1)}–${fmt(p.q3)}\n5th–95th percentile: ${fmt(p.lo)}–${fmt(p.hi)}`,x,sy(p.med));
      });
    }else if(mode.type==="scatter"){
      const plotClip = make("clipPath",{id:"dep-scatter-clip"});
      make("rect",{x:L,y:T,width:PW,height:PH},undefined,plotClip);
      const dots = make("g",{"clip-path":"url(#dep-scatter-clip)"});
      for(const p of points){
        if(p.x<xmin||p.x>xmax||p.y<ymin||p.y>ymax)continue;
        const radius=2+Math.min(5,Math.sqrt(p.r.population)/24);
        const dot=make("circle",{cx:sx(p.x),cy:sy(p.y),r:radius,fill:colour[p.d-1],"fill-opacity":.48,stroke:"none"},undefined,dots);
        interactive(dot,`${p.r.name} (${p.r.code})\nIMD score: ${fmt(p.x)}; derived decile ${p.d}\nRate: ${fmt(p.y)} per 1,000\nExpected cases: ${fmt(p.r.expectedCases)}\nIncluded population: ${fmt(p.r.population)}\nLower–upper scenarios: ${fmt(p.r.lowerCases)}–${fmt(p.r.upperCases)}`,sx(p.x),sy(p.y));
      }
      // Pan with drag and zoom around the pointer using the mouse wheel.
      const hit=make("rect",{x:L,y:T,width:PW,height:PH,fill:"transparent",style:"cursor:grab;touch-action:none"});
      svg.insertBefore(hit,dots);
      let start=null, dragged=false;
      const coords=event=>{
        const rect=svg.getBoundingClientRect();
        return {x:Math.max(L,Math.min(L+PW,(event.clientX-rect.left)*W/rect.width)),
                y:Math.max(T,Math.min(T+PH,(event.clientY-rect.top)*H/rect.height))};
      };
      const fromX=px=>xmin+(px-L)/PW*(xmax-xmin);
      const fromY=py=>ymax-(py-T)/PH*(ymax-ymin);
      const pan=(dx,dy)=>{
        const xshift=dx/PW*(xmax-xmin);
        const yshift=dy/PH*(ymax-ymin);
        scatterView={xmin:xmin-xshift,xmax:xmax-xshift,
          ymin:ymin+yshift,ymax:ymax+yshift};
      };
      hit.addEventListener("pointerdown",event=>{
        if(event.button!==0)return;
        event.preventDefault();
        start=coords(event);dragged=false;
        hit.style.cursor="grabbing";
        hit.setPointerCapture(event.pointerId);
      });
      hit.addEventListener("pointermove",event=>{
        if(!start)return;
        const end=coords(event);
        const dx=end.x-start.x,dy=end.y-start.y;
        if(Math.abs(dx)+Math.abs(dy)>2)dragged=true;
        // Move the points immediately while dragging; recompute axes on release.
        dots.setAttribute("transform",`translate(${dx} ${dy})`);
      });
      hit.addEventListener("pointerup",event=>{
        if(!start)return;
        const end=coords(event);
        const dx=end.x-start.x,dy=end.y-start.y;
        start=null;hit.style.cursor="grab";
        if(dragged){pan(dx,dy);renderChart(lastSummary);}
        else dots.removeAttribute("transform");
      });
      hit.addEventListener("pointercancel",()=>{
        start=null;dragged=false;hit.style.cursor="grab";
        dots.removeAttribute("transform");
      });
      svg.addEventListener("wheel",event=>{
        const c=coords(event);
        if(c.x<L||c.x>L+PW||c.y<T||c.y>T+PH)return;
        event.preventDefault();
        const factor=event.deltaY<0?.82:1.22;
        const ax=fromX(c.x),ay=fromY(c.y);
        scatterView={
          xmin:ax+(xmin-ax)*factor,xmax:ax+(xmax-ax)*factor,
          ymin:Math.max(0,ay+(ymin-ay)*factor),ymax:ay+(ymax-ay)*factor
        };
        renderChart(lastSummary);
      },{passive:false});
      hit.addEventListener("dblclick",()=>{scatterView=null;renderChart(lastSummary);});
    }else if(mode.type==="concentration"){
      make("line",{x1:sx(0),y1:sy(0),x2:sx(100),y2:sy(100),stroke:"#94a3b8","stroke-dasharray":"5 5"});
      // 6,856 vertices remain in the path; tooltips sampled at every ~1% for usability.
      make("polyline",{points:points.map(p=>`${sx(p.x)},${sy(p.y)}`).join(" "),fill:"none",stroke:"#4338ca","stroke-width":2.6});
      const step=Math.max(1,Math.floor((points.length-1)/100));
      points.forEach((p,i)=>{
        if(i%step && i!==points.length-1)return;
        const dot=make("circle",{cx:sx(p.x),cy:sy(p.y),r:3.5,fill:"#4338ca",stroke:"#fff"});
        interactive(dot,`${fmt(p.x)}% of MSOAs (most deprived first)\n${fmt(p.y)}% of modelled CHB cases\nCumulative expected cases: ${fmt(p.cases)}\nMSOAs included: ${p.n}`,sx(p.x),sy(p.y));
      });
    }else{
      const x=i=>sx(i+1);
      const band=points.map((p,i)=>`${x(i)},${sy(p.upper)}`).join(" ")+" "+points.slice().reverse().map((p,j)=>`${x(points.length-1-j)},${sy(p.lower)}`).join(" ");
      make("polygon",{points:band,fill:"#818cf8","fill-opacity":.20});
      make("polyline",{points:points.map((p,i)=>`${x(i)},${sy(p.central)}`).join(" "),fill:"none",stroke:"#4338ca","stroke-width":2.5});
      points.forEach((p,i)=>{
        const dot=make("circle",{cx:x(i),cy:sy(p.central),r:points.length>20?3:5,fill:"#4338ca",stroke:"#fff"});
        const name=mode.type==="rank"?`Rank group ${p.g.decile} (ranks ${p.g.rankStart}–${p.g.rankEnd})`:`IMD decile ${p.g.decile}`;
        interactive(dot,`${name}\nCentral: ${fmt(p.central)}\nLower: ${fmt(p.lower)}\nUpper: ${fmt(p.upper)}\nExpected cases: ${fmt(p.g.cases)}\nIncluded population: ${fmt(p.g.population)}\nMSOAs: ${p.g.msoas}`,x(i),sy(p.central));
      });
    }
    if(scatterMode){
      const controls=document.createElement("div");
      controls.className="dep-scatter-controls";
      const label=document.createElement("span");label.textContent="Drag to pan · Scroll to zoom · Double-click to reset";
      const zoomIn=document.createElement("button");zoomIn.type="button";zoomIn.textContent="Zoom +";
      const zoomOut=document.createElement("button");zoomOut.type="button";zoomOut.textContent="Zoom −";
      const reset=document.createElement("button");reset.type="button";reset.textContent="Reset view";
      const zoom=factor=>{
        const cx=(xmin+xmax)/2,cy=(ymin+ymax)/2;
        const hx=(xmax-xmin)*factor/2,hy=(ymax-ymin)*factor/2;
        scatterView={xmin:cx-hx,xmax:cx+hx,ymin:Math.max(0,cy-hy),ymax:cy+hy};
        renderChart(lastSummary);
      };
      zoomIn.addEventListener("click",()=>zoom(.6));
      zoomOut.addEventListener("click",()=>zoom(1.6));
      reset.addEventListener("click",()=>{scatterView=null;renderChart(lastSummary);});
      controls.append(label,zoomIn,zoomOut,reset);wrap.appendChild(controls);
    }
    shell.append(svg,tip);wrap.appendChild(shell);
    const note=document.createElement("p");note.className="help-text";
    note.textContent=mode.type==="box"?"Boxes show the interquartile range of MSOA rates, centre line is the median; whiskers mark the 5th–95th percentiles. These are spatial distributions, not Polaris uncertainty intervals.":
      mode.type==="scatter"?"Each dot represents an English MSOA; size reflects included population. Drag to move the plot, scroll to zoom around the pointer, or use the zoom buttons. Initial view caps the Y-axis at the 99th percentile.":
      mode.type==="concentration"?"English MSOAs are ordered from most to least deprived. Dashed diagonal denotes equal burden per MSOA, not equal burden per resident.":
      mode.type==="rank"?"All English MSOAs are represented in 100 consecutive rank groups; each point shows the group aggregate.":
      "The shaded band represents lower and upper bounds-based scenarios, not a formally propagated 95% uncertainty interval. The Y-axis may be zoomed for clarity.";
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
