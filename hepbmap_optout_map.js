"use strict";
/* A&E map: independent instance of the Interactive Map's MSOA rendering,
   with opt-out layers enabled by default. Does not mutate app.js state. */
(() => {
  const $ = id => document.getElementById(id);
  const pc = x => String(x || "").toUpperCase().replace(/\s+/g, "");
  const fmt = x => Number.isFinite(x) ? new Intl.NumberFormat("en-GB", {maximumFractionDigits:2}).format(x) : "N/A";
  const palettes = {
    YlOrRd:["#ffffcc","#ffeda0","#fed976","#feb24c","#fd8d3c","#f03b20","#bd0026"],
    viridis:["#440154","#443983","#31688e","#21918c","#35b779","#90d743","#fde725"],
    magma:["#000004","#2c115f","#721f81","#b73779","#f1605d","#feb078","#fcfdbf"],
    Blues:["#f7fbff","#deebf7","#c6dbef","#9ecae1","#6baed6","#3182bd","#08519c"],
    Greens:["#f7fcf5","#e5f5e0","#c7e9c0","#a1d99b","#74c476","#31a354","#006d2c"],
    Purples:["#fcfbfd","#efedf5","#dadaeb","#bcbddc","#9e9ac8","#756bb1","#54278f"]
  };
  let map, msoaLayer, coveredLayer, yesLayer, otherLayer, legend;
  let currentRowsByCode = new Map();
  let started=false, starting=false, requestNumber=0, statusPrefix="";
  const coverageCache=new Map();
  const selectedCountries=new Set();
  const controls={};
  const status = text => { if ($("optout-map-status")) $("optout-map-status").textContent=text; };
  async function getJSON(path) {
    const r=await fetch(path,{cache:"no-cache"});
    if(!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
    return r.json();
  }
  function addControls() {
    const host=$("optout-map-controls");
    if(!host) throw new Error("Missing #optout-map-controls");
    if(!$('optout-map-status')) {
      const p=document.createElement('p');p.id='optout-map-status';p.className='help-text';p.setAttribute('aria-live','polite');host.after(p);
    }
    if($('optout-map-settings')) return;
    const details=document.createElement('details');details.id='optout-map-settings';
    details.style.cssText='width:100%;border:1px solid #bdcbd9;border-radius:8px;padding:10px;';
    const summary=document.createElement('summary');summary.textContent='Map Settings';summary.style.cssText='cursor:pointer;font-weight:700;color:#005eb8;';
    const body=document.createElement('div');body.style.cssText='display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px;padding-top:12px;';
    const select=(id,label,options,defaultValue)=>{
      const box=document.createElement('label');box.style.cssText='display:grid;gap:4px;';box.textContent=label;
      const input=document.createElement('select');input.id=id;
      for(const [value,text] of options){const opt=document.createElement('option');opt.value=value;opt.textContent=text;input.append(opt);}
      input.value=defaultValue;box.append(input);body.append(box);controls[id]=input;return input;
    };
    const check=(id,label,checked)=>{
      const box=document.createElement('label');box.style.cssText='display:flex;align-items:center;gap:6px;';
      const input=document.createElement('input');input.type='checkbox';input.id=id;input.checked=checked;
      box.append(input,document.createTextNode(label));body.append(box);controls[id]=input;return input;
    };
    const range=(id,label,min,max,step,value)=>{
      const box=document.createElement('label');box.style.cssText='display:grid;gap:4px;';box.textContent=label;
      const input=document.createElement('input');input.type='range';input.id=id;input.min=min;input.max=max;input.step=step;input.value=value;
      box.append(input);body.append(box);controls[id]=input;return input;
    };
    select('optout-metric','Map metric', [['expected_cases','Expected CHB cases'],['selected_population','Included country-of-birth population'],['cases_per_1000','Cases per 1,000 included residents']],'cases_per_1000');
    select('optout-palette','Colours',Object.keys(palettes).map(x=>[x,x]),'magma');
    check('optout-reverse','Reverse colours',true);
    select('optout-scale','Colour scale',[['continuous','Continuous'],['quantile','Quantiles'],['bins','Equal-width bands']],'continuous');
    select('optout-threshold','Minimum expected CHB cases',[[0,'All'],[5,'5'],[10,'10'],[20,'20'],[50,'50']],'0');
    select('optout-top','Highest-burden areas',[[0,'All'],[500,'Top 500'],[250,'Top 250'],[100,'Top 100'],[50,'Top 50'],[20,'Top 20']],'0');
    range('optout-opacity','MSOA overlay opacity',0,1,.05,.8);
    range('optout-border','MSOA boundary thickness',0,2,.1,.1);
    check('optout-msoa-toggle','Show MSOA overlay',true);
    select('optout-time','Driving time',[[15,'15 minutes'],[30,'30 minutes'],[45,'45 minutes'],[60,'60 minutes']],'30');
    select('optout-mode','Show areas',[['covered','Within driving-time coverage'],['uncovered','Outside driving-time coverage']],'covered');
    const countryBox=document.createElement('div');countryBox.style.cssText='grid-column:1/-1;';
    const countryDetails=document.createElement('details');
    const countrySummary=document.createElement('summary');countrySummary.textContent='Country-of-birth selection';
    const buttons=document.createElement('div');buttons.style.margin='8px 0';
    const all=document.createElement('button');all.type='button';all.textContent='Select all';
    const none=document.createElement('button');none.type='button';none.textContent='Clear all';none.style.marginLeft='8px';
    buttons.append(all,none);
    const list=document.createElement('div');list.style.cssText='max-height:180px;overflow:auto;display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:4px;';
    for(const row of state.countrySummary.slice().sort((a,b)=>String(a.COB).localeCompare(String(b.COB)))) {
      const name=String(row.COB);selectedCountries.add(name);
      const label=document.createElement('label');const input=document.createElement('input');input.type='checkbox';input.checked=true;input.value=name;
      input.addEventListener('change',()=>{if(input.checked)selectedCountries.add(name);else selectedCountries.delete(name);renderMsoas();});
      label.append(input,document.createTextNode(' '+name));list.append(label);
    }
    all.addEventListener('click',()=>{list.querySelectorAll('input').forEach(i=>{i.checked=true;selectedCountries.add(i.value);});renderMsoas();});
    none.addEventListener('click',()=>{list.querySelectorAll('input').forEach(i=>i.checked=false);selectedCountries.clear();renderMsoas();});
    countryDetails.append(countrySummary,buttons,list);countryBox.append(countryDetails);body.append(countryBox);
    details.append(summary,body);host.append(details);
    for(const id of ['optout-metric','optout-palette','optout-reverse','optout-scale','optout-threshold','optout-top','optout-opacity','optout-border','optout-msoa-toggle']) controls[id].addEventListener('input',renderMsoas);
    for(const id of ['optout-time','optout-mode']) controls[id].addEventListener('change',updateCoverage);
    for(const id of ['show-optout-sites','show-nonoptout-sites','show-optout-30min']) $(id)?.addEventListener('change',applyLayers);
    const otherLabel=$('show-nonoptout-sites')?.closest('label');
    if(otherLabel) { const text=[...otherLabel.childNodes].find(n=>n.nodeType===Node.TEXT_NODE);if(text)text.textContent=' A&E departments not recorded as participating'; }
    const coverageLabel=$('show-optout-30min')?.closest('label');
    if(coverageLabel) {const text=[...coverageLabel.childNodes].find(n=>n.nodeType===Node.TEXT_NODE);if(text)text.textContent=' Driving-time coverage';}
  }
  function show(layer,visible) {if(!layer||!map)return;if(visible&&!map.hasLayer(layer))layer.addTo(map);if(!visible&&map.hasLayer(layer))map.removeLayer(layer);}
  function applyLayers(){
    show(msoaLayer,!!$('optout-msoa-toggle')?.checked);
    show(coveredLayer,!!$('show-optout-30min')?.checked);
    show(yesLayer,!!$('show-optout-sites')?.checked);
    show(otherLayer,!!$('show-nonoptout-sites')?.checked);
  }
  function quantile(sorted,p){const pos=(sorted.length-1)*p,lo=Math.floor(pos),hi=Math.ceil(pos);return sorted[lo]*(1-(pos-lo))+sorted[hi]*(pos-lo);}
  function renderMsoas(){
    if(!map||!state.geojson?.features)return;
    const rows=[];
    for(const area of state.msoaLookup){
      let population=0,expectedCases=0;
      for(const r of state.recordsByMsoa.get(String(area.msoa21_code))||[]){
        if(!selectedCountries.has(r.country))continue;
        const n=Number(r.population)||0;population+=n;expectedCases+=n*(state.prevalenceByCountry.get(r.country)||0)/100;
      }
      rows.push({code:String(area.msoa21_code),name:area.msoa21_name,laName:area.la_name,population,expectedCases,casesPer1000:population>0?1000*expectedCases/population:null});
    }
    rows.sort((a,b)=>b.expectedCases-a.expectedCases||a.code.localeCompare(b.code));
    const threshold=+controls['optout-threshold'].value,top=+controls['optout-top'].value;
    let displayed=rows.filter(r=>r.expectedCases>=threshold);
    if(top>0)displayed=displayed.slice(0,top);
    const byCode=new Map(displayed.map(r=>[r.code,r]));
    currentRowsByCode=byCode;
    const metric=controls['optout-metric'].value;
    const metricValue=r=>metric==='expected_cases'?r.expectedCases:metric==='selected_population'?r.population:r.casesPer1000;
    const values=displayed.map(metricValue).filter(Number.isFinite).sort((a,b)=>a-b);
    const minimum=values.length?values[0]:0,maximum=values.length?values[values.length-1]:0;
    const palette=palettes[controls['optout-palette'].value].slice();
    if(controls['optout-reverse'].checked)palette.reverse();
    const scale=controls['optout-scale'].value;
    const breaks=Array.from({length:8},(_,i)=>scale==='quantile'&&values.length?quantile(values,i/7):minimum+(maximum-minimum)*i/7);
    const colour=value=>{
      if(!Number.isFinite(value))return '#cccccc';
      if(maximum===minimum)return palette[6];
      if(scale==='continuous')return palette[Math.min(6,Math.floor(Math.max(0,Math.min(1,(value-minimum)/(maximum-minimum)))*7))];
      for(let i=0;i<7;i++)if(value<=breaks[i+1])return palette[i];return palette[6];
    };
    if(!msoaLayer){
      msoaLayer=L.geoJSON(state.geojson,{pane:'optoutMsoa',smoothFactor:1.5,style:{fillOpacity:0,weight:0},
        onEachFeature(feature,layer){
          layer.on('click',()=>{
            const code=String(feature.properties?.msoa21_code),r=currentRowsByCode.get(code);
            if(!r)return;
            const box=document.createElement('div');const title=document.createElement('strong');title.textContent=r.name;
            const p=document.createElement('p');p.textContent=`${r.laName} | ${r.code} | Expected CHB cases: ${fmt(r.expectedCases)} | Included population: ${fmt(r.population)} | Cases per 1,000 included: ${fmt(r.casesPer1000)}`;
            box.append(title,p);layer.bindPopup(box).openPopup();
          });
        }
      });
    }
    msoaLayer.eachLayer(layer=>{
      const r=byCode.get(String(layer.feature?.properties?.msoa21_code));
      layer.setStyle(r?{fillColor:colour(metricValue(r)),fillOpacity:+controls['optout-opacity'].value,color:'#fff',weight:+controls['optout-border'].value,opacity:1}:{fillOpacity:0,opacity:0,weight:0});
      if(r){
        const content=`<strong>${escapeText(r.name)}</strong><br>${escapeText(r.laName)}<br>Expected CHB cases: ${fmt(r.expectedCases)}<br>Included population: ${fmt(r.population)}<br>Cases per 1,000 included: ${fmt(r.casesPer1000)}`;
        layer.bindTooltip(content,{sticky:true});
      } else layer.unbindTooltip();
    });
    if(legend)map.removeControl(legend);
    legend=L.control({position:'bottomright'});
    legend.onAdd=()=>{
      const box=L.DomUtil.create('div','leaflet-control leaflet-bar');box.style.cssText='background:rgba(255,255,255,.96);padding:10px 12px;border-radius:5px;min-width:205px;box-sizing:border-box;';
      const title=document.createElement('strong');title.textContent=metric==='expected_cases'?'Expected CHB cases':metric==='selected_population'?'Included population':'Cases per 1,000 included';box.append(title);
      if(scale==='continuous'){
        const bar=document.createElement('div');bar.style.cssText=`width:190px;height:18px;margin-top:7px;background:linear-gradient(to right,${palette.map((c,i)=>`${c} ${i/6*100}%`).join(',')});border:1px solid #bbb;`;box.append(bar);
        const ends=document.createElement('div');ends.style.cssText='display:flex;justify-content:space-between;font-size:11px;';ends.textContent='';
        const a=document.createElement('span');a.textContent=fmt(minimum);const b=document.createElement('span');b.textContent=fmt(maximum);ends.append(a,b);box.append(ends);
      }else for(let i=0;i<7;i++){
        const line=document.createElement('div');line.style.cssText='display:flex;align-items:center;gap:7px;font-size:12px;margin-top:3px;';
        const swatch=document.createElement('span');swatch.style.cssText=`display:inline-block;width:18px;height:14px;background:${palette[i]};border:1px solid #ddd;`;
        const label=document.createElement('span');label.textContent=`${fmt(breaks[i])}–${fmt(breaks[i+1])}`;line.append(swatch,label);box.append(line);
      }
      L.DomEvent.disableClickPropagation(box);L.DomEvent.disableScrollPropagation(box);return box;
    };legend.addTo(map);applyLayers();
  }
  function escapeText(value){return String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');}
  function hospitalMarker(s,yes){
    const m=L.circleMarker([+s.latitude,+s.longitude],{pane:'optoutHospitals',radius:4,color:'#fff',weight:1,fillColor:yes?'#16a34a':'#dc2626',fillOpacity:.95});
    const box=document.createElement('div');const title=document.createElement('strong');title.textContent=s.name||'A&E department';
    const p=document.createElement('p');p.textContent=`${s.postcode||''} | ${yes?'Reported opt-out BBV testing (7 Dec 2026)':'Not recorded as participating (7 Dec 2026)'}`;box.append(title,p);m.bindPopup(box);return m;
  }
  async function loadHospitals(){
    const [all,yes]=await Promise.all([getJSON('data/ae_departments_geocoded.json'),getJSON('ae_hbv_optout_sites.json')]);
    if(!Array.isArray(all)||!Array.isArray(yes))throw new Error('Hospital lists must be arrays');
    const valid=s=>s&&s.latitude!=null&&s.longitude!=null&&Number.isFinite(+s.latitude)&&Number.isFinite(+s.longitude);
    const yesPosts=new Set(yes.map(s=>pc(s.postcode)).filter(Boolean));
    const allPosts=new Set(all.map(s=>pc(s.postcode)).filter(Boolean));
    yesLayer=L.layerGroup();otherLayer=L.layerGroup();
    for(const s of all)if(valid(s))hospitalMarker(s,yesPosts.has(pc(s.postcode))).addTo(yesPosts.has(pc(s.postcode))?yesLayer:otherLayer);
    for(const s of yes)if(valid(s)&&!allPosts.has(pc(s.postcode)))hospitalMarker(s,true).addTo(yesLayer);
    statusPrefix=`${yesLayer.getLayers().length} reported participating sites; ${otherLayer.getLayers().length} other A&E sites.`;applyLayers();
  }
  async function updateCoverage(){
    if(!map)return;
    const time=+$('optout-time').value,mode=$('optout-mode').value,key=`${mode}_${time}`,request=++requestNumber;
    status(`${statusPrefix} Loading ${time}-minute ${mode} coverage...`);
    try{
      let geo=coverageCache.get(key);
      if(!geo){
        geo=await getJSON(`data/ae_coverage/ae_bbv_coverage/${key}min.geojson`);
        if(geo.type!=='FeatureCollection'||!Array.isArray(geo.features)||geo.features.length!==1)throw new Error('Invalid coverage GeoJSON');
        const meta=geo.features[0].properties||{};
        if(+meta.threshold_minutes!==time||meta.coverage_type!==mode||+meta.hospital_count!==89||meta.routing_engine!=='Valhalla')throw new Error('Coverage metadata mismatch');
        coverageCache.set(key,geo);
      }
      if(request!==requestNumber)return;
      if(coveredLayer)map.removeLayer(coveredLayer);
      const color=mode==='covered'?'#2563eb':'#dc2626';
      coveredLayer=L.geoJSON(geo,{pane:'optoutCoverage',interactive:false,style:{color,fillColor:color,weight:1.5,fillOpacity:.28}});
      applyLayers();status(`${statusPrefix} ${time}-minute ${mode} area loaded. Modelled driving times, not live traffic.`);
    }catch(error){if(request===requestNumber)status(`${statusPrefix} Coverage unavailable: ${error.message}`);}
  }
  async function initialise(){
    if(started||starting||!$('optout-map')||!window.L||typeof state==='undefined'||!state.dataLoaded||!state.geojson||!state.recordsByMsoa?.size)return;
    starting=true;
    try{
      addControls();
      if (!map) map=L.map('optout-map',{minZoom:5,maxZoom:14,worldCopyJump:false,preferCanvas:true});
      if (!map.getPane('optoutMsoa')) {
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',{minZoom:5,maxZoom:14,noWrap:true,attribution:'&copy; OpenStreetMap contributors'}).addTo(map);
      map.fitBounds([[49,-11],[61,3]]);
      map.createPane('optoutMsoa').style.zIndex=410;
      map.createPane('optoutCoverage').style.zIndex=420;
      map.createPane('optoutHospitals').style.zIndex=450;
      }
      renderMsoas();status('MSOA overlay loaded; loading hospitals...');
      if(!yesLayer) await loadHospitals();await updateCoverage();started=true;
    }catch(error){status(`A&E map could not load: ${error.message}`);console.error(error);}
    finally{starting=false;if(map)setTimeout(()=>map.invalidateSize(),150);}
  }
  function refresh(){if(!$('ae-optout')?.classList.contains('active'))return;initialise();if(map)setTimeout(()=>map.invalidateSize(),150);}
  document.addEventListener('DOMContentLoaded',()=>{
    const panel=$('ae-optout');if(panel)new MutationObserver(refresh).observe(panel,{attributes:true,attributeFilter:['class']});
    document.querySelectorAll('[data-tab="ae-optout"]').forEach(button=>button.addEventListener('click',()=>setTimeout(refresh,100)));
    refresh();
  });
})();
