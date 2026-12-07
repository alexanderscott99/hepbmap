"use strict";
/* HepBMap A&E opt-out dashboard, 2026-12-07.
   Replaces the previous dashboard JS. Does not modify app.js or map overlays.
   Coverage classification: MSOA bounding-box centre, NOT a resident-level travel time.
   Optional files: data/ae_coverage/optout_hospitals.json (array of hospital objects),
   data/ae_coverage/optout_expansion.json (precomputed candidate scenario array).
*/
(() => {
  const TIMES=[15,30,45,60], SITE_COUNT=89;
  const BASE='data/ae_coverage/ae_bbv_coverage/';
  const $=id=>document.getElementById(id);
  const fmt=n=>Number.isFinite(n)?new Intl.NumberFormat('en-GB',{maximumFractionDigits:0}).format(n):'Not available';
  const pct=n=>Number.isFinite(n)?n.toFixed(1)+'%':'Not available';
  const safe=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const set=(id,s)=>{if($(id))$(id).textContent=s};
  let rows=[], classified=[], geometries={}, hospitals=[], scenarios=[], ready=false;
  const insideRing=(p,ring)=>{let hit=false;for(let i=0,j=ring.length-1;i<ring.length;j=i++){const a=ring[i],b=ring[j];if((a[1]>p[1])!==(b[1]>p[1]) && p[0]<(b[0]-a[0])*(p[1]-a[1])/(b[1]-a[1])+a[0])hit=!hit;}return hit};
  const insidePoly=(p,poly)=>!!poly?.length&&insideRing(p,poly[0])&&!poly.slice(1).some(r=>insideRing(p,r));
  const inside=(p,g)=>g?.type==='Polygon'?insidePoly(p,g.coordinates):g?.type==='MultiPolygon'?g.coordinates.some(poly=>insidePoly(p,poly)):false;
  async function json(path,optional=false){const r=await fetch(path,{cache:'no-cache'});if(!r.ok){if(optional&&r.status===404)return null;throw Error(path+': HTTP '+r.status)}return r.json()}
  async function coverage(t){const d=await json(BASE+'covered_'+t+'min.geojson');if(d?.type!=='FeatureCollection'||d.features?.length!==1)throw Error('Invalid coverage GeoJSON at '+t+' minutes');const f=d.features[0],m=f.properties||{};if(Number(m.threshold_minutes)!==t||m.coverage_type!=='covered'||Number(m.hospital_count)!==SITE_COUNT||m.routing_engine!=='Valhalla'||!['Polygon','MultiPolygon'].includes(f.geometry?.type))throw Error('Coverage metadata/geometry mismatch at '+t+' minutes');return f.geometry}
  // Leaflet's bounds centre is a reproducible approximation; it can lie outside the MSOA.
  function points(){const out=new Map();for(const f of state.geojson.features){const code=f.properties?.msoa21_code;if(!code||!f.geometry)continue;const b=L.geoJSON(f).getBounds();if(b.isValid()){const c=b.getCenter();out.set(String(code),[c.lng,c.lat])}}return out}
  const band=r=>r.band===0?'Within 15 min':r.band===1?'15–30 min':r.band===2?'30–45 min':r.band===3?'45–60 min':'>60 min';
  const threshold=r=>r.band===0?'≤15':r.band===1?'15–30':r.band===2?'30–45':r.band===3?'45–60':'>60';
  // Interactive table: sortable headings, page length, and page navigation.
  function table(el,headers,data){
    if(!el)return;
    const prior=el._tablePrefs||{column:-1,descending:false,length:25,page:0};
    const prefs={...prior};
    el._tablePrefs=prefs;
    const text=v=>String(v??'').replace(/<[^>]*>/g,'').replace(/&(?:amp|lt|gt|quot|#39);/g,' ').trim();
    const compare=(a,b)=>{
      const x=text(a),y=text(b);
      const nx=Number(x.replace(/[,£%]/g,'')),ny=Number(y.replace(/[,£%]/g,''));
      if(x!==''&&y!==''&&Number.isFinite(nx)&&Number.isFinite(ny))return nx-ny;
      return x.localeCompare(y,'en-GB',{numeric:true,sensitivity:'base'});
    };
    function draw(){
      const sorted=data.slice();
      if(prefs.column>=0)sorted.sort((a,b)=>(prefs.descending?-1:1)*compare(a[prefs.column],b[prefs.column]));
      const length=prefs.length===0?Math.max(1,sorted.length):prefs.length;
      const pages=Math.max(1,Math.ceil(sorted.length/length));
      prefs.page=Math.min(Math.max(0,prefs.page),pages-1);
      const shown=sorted.slice(prefs.page*length,(prefs.page+1)*length);
      el.innerHTML='<div class="optout-table-tools" style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin:12px 0">'+
        '<label>Show <select class="optout-page-length" aria-label="Rows per page">'+
        [10,25,50,0].map(n=>'<option value="'+n+'" '+(prefs.length===n?'selected':'')+'>'+(n||'All')+'</option>').join('')+
        '</select> rows</label><span>'+fmt(sorted.length)+' total</span></div>'+
        '<div class="table-wrapper"><table class="simple-table"><thead><tr>'+headers.map((h,i)=>
        '<th><button type="button" data-sort="'+i+'" aria-label="Sort by '+safe(h)+'" style="font:inherit;font-weight:700;border:0;background:transparent;color:inherit;cursor:pointer;text-align:left;padding:3px">'+safe(h)+(prefs.column===i?(prefs.descending?' ▼':' ▲'):' ↕')+'</button></th>').join('')+
        '</tr></thead><tbody>'+shown.map(r=>'<tr>'+r.map(c=>'<td>'+c+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>'+
        '<div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin:10px 0">'+
        '<button type="button" class="secondary-button optout-prev" '+(prefs.page===0?'disabled':'')+'>Previous</button>'+
        '<span aria-live="polite">'+(sorted.length?prefs.page*length+1:0)+'–'+Math.min(sorted.length,(prefs.page+1)*length)+' of '+fmt(sorted.length)+'</span>'+
        '<button type="button" class="secondary-button optout-next" '+(prefs.page>=pages-1?'disabled':'')+'>Next</button></div>';
      el.querySelectorAll('[data-sort]').forEach(btn=>btn.addEventListener('click',()=>{
        const col=Number(btn.dataset.sort);
        prefs.descending=prefs.column===col?!prefs.descending:false;
        prefs.column=col;prefs.page=0;draw();
      }));
      el.querySelector('.optout-page-length').addEventListener('change',e=>{prefs.length=Number(e.target.value);prefs.page=0;draw()});
      el.querySelector('.optout-prev').addEventListener('click',()=>{prefs.page--;draw()});
      el.querySelector('.optout-next').addEventListener('click',()=>{prefs.page++;draw()});
    }
    draw();
  }
  function download(filename,headers,data){const q=x=>'"'+String(x??'').replace(/"/g,'""')+'"';const csv=[headers,...data].map(r=>r.map(q).join(',')).join('\r\n');const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download=filename;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000)}
  function controls(container,html){container.innerHTML=html}
  function renderNational(){const totals=classified.reduce((a,r)=>(a.pop+=r.population,a.cases+=r.expectedCases,a),{pop:0,cases:0});const stats=TIMES.map((t,i)=>{const rs=classified.filter(r=>r.band<=i);const pop=rs.reduce((a,r)=>a+r.population,0),cases=rs.reduce((a,r)=>a+r.expectedCases,0);return [t,rs.length,pop,totals.pop?100*pop/totals.pop:NaN,cases,totals.cases?100*cases/totals.cases:NaN]});set('optout-sites',fmt(SITE_COUNT));set('optout-population',pct(stats[1][3]));set('optout-burden',pct(stats[1][5]));set('optout-uncovered',fmt(totals.cases-stats[3][4]));const el=$('optout-national-coverage');el.innerHTML='<div class="table-wrapper"><table class="simple-table"><thead><tr>'+['Driving time','MSOAs classified within','Included population','Included population (%)','Modelled CHB cases','Modelled CHB burden (%)'].map(h=>'<th>'+safe(h)+'</th>').join('')+'</tr></thead><tbody>'+stats.map(r=>'<tr>'+[safe(r[0]+' min'),fmt(r[1]),fmt(r[2]),pct(r[3]),fmt(r[4]),pct(r[5])].map(c=>'<td>'+c+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>';el.insertAdjacentHTML('beforeend','<p class="help-text">Classification uses MSOA bounding-box centres, not individual residents. All percentages refer to MSOAs with matched points and to included non-UK-born residents only. Coverage is geographical accessibility, not testing uptake.</p>');const label=$('optout-uncovered')?.previousElementSibling;if(label&&label.classList.contains('summary-label'))label.textContent='Modelled CHB cases in MSOAs classified outside 60-minute coverage';}
  function renderRegional(){const el=$('optout-regional-comparison');if(!el)return;const groups=new Map();for(const r of classified){const key=r.laCode||r.laName||'Unknown';if(!groups.has(key))groups.set(key,{name:r.laName||key,n:0,pop:0,cases:0,p30:0,c30:0,p60:0,c60:0});const g=groups.get(key);g.n++;g.pop+=r.population;g.cases+=r.expectedCases;if(r.band<=1){g.p30+=r.population;g.c30+=r.expectedCases}if(r.band<=3){g.p60+=r.population;g.c60+=r.expectedCases}}const data=[...groups.values()].sort((a,b)=>b.cases-a.cases);controls(el,'<p class="help-text">Local Authority comparison (regional boundaries are not included in the supplied lookup). Coverage uses MSOA representative points.</p><label for="optout-la-search">Find Local Authority</label> <input id="optout-la-search" type="search" placeholder="Search authorities" style="max-width:280px;width:100%;padding:7px"> <button type="button" class="secondary-button" id="optout-la-download">Download CSV</button><div id="optout-la-table"></div>');const headers=['Local Authority','MSOAs','Included population','Expected CHB cases','Population ≤30 min','CHB burden ≤30 min','CHB burden ≤60 min'];const raw=g=>[g.name,g.n,g.pop,g.cases,g.pop?100*g.p30/g.pop:null,g.cases?100*g.c30/g.cases:null,g.cases?100*g.c60/g.cases:null];const draw=()=>{const q=$('optout-la-search').value.toLowerCase();table($('optout-la-table'),headers,data.filter(g=>g.name.toLowerCase().includes(q)).map(g=>[safe(g.name),fmt(g.n),fmt(g.pop),fmt(g.cases),pct(g.pop?100*g.p30/g.pop:NaN),pct(g.cases?100*g.c30/g.cases:NaN),pct(g.cases?100*g.c60/g.cases:NaN)]))};$('optout-la-search').addEventListener('input',draw);$('optout-la-download').addEventListener('click',()=>download('optout_local_authority_coverage.csv',headers,data.map(raw)));draw()}
  function goMap(code){const btn=document.querySelector('.tab-button[data-tab="map-tab"]');btn?.click();if(typeof state!=='undefined'){state.selectedMsoaCode=code;if(typeof renderSelectedMsoaProfile==='function')renderSelectedMsoaProfile();const layer=state.geoLayer?.getLayers().find(l=>String(l.feature?.properties?.msoa21_code)===code);if(layer&&state.map){state.map.fitBounds(layer.getBounds(),{maxZoom:11});layer.fire('click')}}}
  function renderGaps(){const el=$('optout-coverage-gaps');if(!el)return;controls(el,'<p class="help-text">Prevalence below means modelled cases per 1,000 <strong>included non-UK-born residents</strong>, not prevalence in the whole MSOA population. Distance is a coverage band, not an exact journey time.</p><label for="optout-gap-time">Outside catchment</label> <select id="optout-gap-time"><option value="30">30 minutes</option><option value="45">45 minutes</option><option value="60" selected>60 minutes</option></select> <label for="optout-gap-min">Minimum cases per 1,000 included</label> <input type="number" id="optout-gap-min" min="0" max="1000" step="1" value="10" style="width:90px"> <label for="optout-gap-sort">Rank by</label> <select id="optout-gap-sort"><option value="rate">Highest modelled rate</option><option value="cases">Most expected cases</option></select> <button type="button" class="secondary-button" id="optout-gap-download">Download CSV</button><p id="optout-gap-count" aria-live="polite"></p><div id="optout-gap-table"></div>');let current=[];const headers=['MSOA','Code','Local Authority','Cases per 1,000 included','Expected cases','Included population','Coverage band'];const raw=r=>[r.name,r.code,r.laName,r.casesPer1000,r.expectedCases,r.population,band(r)];const draw=()=>{const t=Number($('optout-gap-time').value),min=Math.max(0,Math.min(1000,Number($('optout-gap-min').value)||0));const index=TIMES.indexOf(t);current=classified.filter(r=>r.band>index&&Number.isFinite(r.casesPer1000)&&r.casesPer1000>=min).sort((a,b)=>$('optout-gap-sort').value==='cases'?b.expectedCases-a.expectedCases:b.casesPer1000-a.casesPer1000);set('optout-gap-count',fmt(current.length)+' matching MSOAs.');table($('optout-gap-table'),[...headers,'Map'],current.map(r=>[safe(r.name),safe(r.code),safe(r.laName),r.casesPer1000.toFixed(2),fmt(r.expectedCases),fmt(r.population),safe(band(r)),'<button type="button" class="secondary-button" data-msoa="'+safe(r.code)+'">View</button>']))};['optout-gap-time','optout-gap-min','optout-gap-sort'].forEach(id=>$(id).addEventListener('change',draw));$('optout-gap-table').addEventListener('click',e=>{const b=e.target.closest('[data-msoa]');if(b)goMap(b.dataset.msoa)});$('optout-gap-download').addEventListener('click',()=>download('optout_msoa_coverage_gaps.csv',headers,current.map(raw)));draw()}
  function renderScatter(){const el=$('optout-scatter');if(!el)return;controls(el,'<p class="help-text">Exact driving times are unavailable. This plot uses ordered catchment bands, with bubble area indicating modelled cases. Hover or focus on a bubble for the MSOA; use the gap table to open it on the map.</p><label for="optout-scatter-min">Minimum cases per 1,000 included</label> <input type="number" id="optout-scatter-min" value="0" min="0" max="1000" step="1" style="width:90px"><div id="optout-scatter-plot" style="overflow-x:auto"></div>');const draw=()=>{const min=Math.max(0,Math.min(1000,Number($('optout-scatter-min').value)||0));const data=classified.filter(r=>r.population>0&&Number.isFinite(r.casesPer1000)&&r.casesPer1000>=min).sort((a,b)=>b.expectedCases-a.expectedCases).slice(0,600);if(!data.length){$('optout-scatter-plot').textContent='No matching MSOAs.';return}const max=Math.max(1,...data.map(r=>r.casesPer1000));const W=820,H=410,left=65,top=20,plotW=710,plotH=320;let s='<svg role="img" aria-label="MSOA modelled HBV rate by opt-out coverage band" viewBox="0 0 '+W+' '+H+'" style="width:100%;max-width:920px;background:#fff">';for(let i=0;i<5;i++){const x=left+plotW*i/4;s+='<line x1="'+x+'" y1="'+top+'" x2="'+x+'" y2="'+(top+plotH)+'" stroke="#d1d5db"/><text x="'+x+'" y="'+(top+plotH+22)+'" text-anchor="middle" font-size="12">'+['≤15','15–30','30–45','45–60','>60'][i]+'</text>'}for(let i=0;i<=4;i++){const y=top+plotH-i*plotH/4;s+='<line x1="'+left+'" y1="'+y+'" x2="'+(left+plotW)+'" y2="'+y+'" stroke="#e5e7eb"/><text x="'+(left-8)+'" y="'+(y+4)+'" text-anchor="end" font-size="12">'+(max*i/4).toFixed(1)+'</text>'}s+='<text x="'+(left+plotW/2)+'" y="'+(H-13)+'" text-anchor="middle" font-size="13">Driving-time coverage band (minutes)</text><text x="14" y="'+(top+plotH/2)+'" transform="rotate(-90 14 '+(top+plotH/2)+')" text-anchor="middle" font-size="13">Cases per 1,000 included</text>';data.forEach((r,i)=>{const x=left+plotW*r.band/4+((i*37%17)-8)*2.3,y=top+plotH-plotH*r.casesPer1000/max,rad=Math.max(2,Math.min(12,2+Math.sqrt(r.expectedCases)/2));s+='<circle cx="'+x+'" cy="'+y+'" r="'+rad+'" fill="#2563eb" fill-opacity="0.36" stroke="#1d4ed8" stroke-width="0.5"><title>'+safe(r.name+' ('+r.code+'): '+r.casesPer1000.toFixed(2)+' per 1,000; '+r.expectedCases.toFixed(1)+' expected cases; '+band(r))+'</title></circle>'});s+='</svg><p class="help-text">Showing up to 600 highest-burden matching MSOAs to keep the chart readable. Plot positions within each band are jittered for visibility, not precise driving times.</p>';$('optout-scatter-plot').innerHTML=s};$('optout-scatter-min').addEventListener('change',draw);draw()}
  async function renderHospitals(){
    const el=$('optout-hospital-directory');if(!el)return;
    const data=await json('ae_hbv_optout_sites.json');
    if(!Array.isArray(data))throw Error('Hospital register is not an array');
    hospitals=data;
    controls(el,'<p class="help-text">Reported opt-out BBV sites, source register 7 December 2026. Select a hospital to locate it on the map.</p><label for="optout-hospital-search">Search hospitals</label> <input id="optout-hospital-search" type="search" placeholder="Name or postcode" style="max-width:320px;width:100%;padding:7px"> <button type="button" class="secondary-button" id="optout-hospital-download">Download CSV</button><div id="optout-hospital-table"></div><p id="optout-hospital-warning" class="help-text"></p>');
    const headers=['Hospital','Postcode','Map'];
    const raw=h=>[h.name||'',h.postcode||''];
    const draw=()=>{
      const q=$('optout-hospital-search').value.toLowerCase();
      const filtered=hospitals.map((h,i)=>({...h,_index:i})).filter(h=>raw(h).join(' ').toLowerCase().includes(q));
      table($('optout-hospital-table'),headers,filtered.map(h=>[
        ...raw(h).map(safe),
        Number.isFinite(Number(h.latitude))&&Number.isFinite(Number(h.longitude))&&h.latitude!==''&&h.longitude!==''
        ?'<button type="button" class="secondary-button" data-hospital="'+h._index+'">View on map</button>':'Coordinates unavailable'
      ]));
    };
    $('optout-hospital-search').addEventListener('input',draw);
    $('optout-hospital-table').addEventListener('click',e=>{
      const button=e.target.closest('[data-hospital]');if(!button)return;
      const h=hospitals[Number(button.dataset.hospital)];if(!h)return;
      const lat=Number(h.latitude),lon=Number(h.longitude);
      if(!Number.isFinite(lat)||!Number.isFinite(lon))return;
      document.querySelector('.tab-button[data-tab="map-tab"]')?.click();
      if(state.map){state.map.setView([lat,lon],12);if(window.L)L.popup().setLatLng([lat,lon]).setContent('<strong>'+safe(h.name||'A&E department')+'</strong><br>'+safe(h.postcode||'')+'<br>Reported opt-out BBV testing').openOn(state.map)}
    });
    $('optout-hospital-download').addEventListener('click',()=>download('optout_hospitals.csv',headers.slice(0,-1),hospitals.map(raw)));
    draw();
    if(hospitals.length!==SITE_COUNT)set('optout-hospital-warning','Warning: hospital register has '+hospitals.length+' records; coverage files specify '+SITE_COUNT+'.');
  }
  async function renderExpansion(){
    const el=$('optout-expansion');if(!el)return;
    const all=await json('data/ae_departments_geocoded.json');
    if(!Array.isArray(all))throw Error('A&E register is not an array');
    const normal=v=>String(v??'').toLowerCase().replace(/[^a-z0-9]/g,'');
    const activePost=new Set(hospitals.map(h=>normal(h.postcode)).filter(Boolean));
    const activeNames=new Set(hospitals.map(h=>normal(h.name)).filter(Boolean));
    // Conservative matching: a hospital with a matching postcode OR exact normalized name is excluded.
    const candidates=all.filter(h=>h?.name && !activeNames.has(normal(h.name)) &&
      !(h.postcode && activePost.has(normal(h.postcode))));
    controls(el,'<p class="help-text">Explore an additional A&E from the existing England and Wales register. Candidates are <strong>not confirmed non-participating</strong>: name/postcode matching is imperfect, and the source register may be outdated. Confirm each site before drawing conclusions. The calculator requests a 30-minute Valhalla isochrone for one hospital at a time. Results use MSOA bounding-box centres, not resident travel times.</p><label for="optout-expansion-search">Find a candidate</label> <input type="search" id="optout-expansion-search" placeholder="Search hospital or postcode" style="width:100%;max-width:300px;padding:7px"> <label for="optout-expansion-select">Candidate A&E</label> <select id="optout-expansion-select" style="width:100%;max-width:450px"></select> <button type="button" class="secondary-button" id="optout-expansion-calculate">Calculate additional 30-minute coverage</button><p id="optout-expansion-status" aria-live="polite"></p><div id="optout-expansion-result"></div>');
    const select=$('optout-expansion-select');let filtered=[];
    function populate(){const q=normal($('optout-expansion-search').value);filtered=candidates.filter(h=>normal(h.name+' '+(h.postcode||'')).includes(q));select.replaceChildren();for(let i=0;i<filtered.length;i++){const o=document.createElement('option');o.value=i;o.textContent=filtered[i].name+(filtered[i].postcode?' | '+filtered[i].postcode:'');select.appendChild(o)}set('optout-expansion-status',filtered.length+' possible candidate A&Es. Please verify participation status.');}
    $('optout-expansion-search').addEventListener('input',populate);populate();
    async function coordinates(h){let lat=Number(h.latitude),lon=Number(h.longitude);if(h.latitude!=null&&h.longitude!=null&&Number.isFinite(lat)&&Number.isFinite(lon)&&Math.abs(lat)<=90&&Math.abs(lon)<=180)return {lat,lon};
      if(!h.postcode)throw Error('No coordinates or postcode for this hospital');
      const ctrl=new AbortController(),timeout=setTimeout(()=>ctrl.abort(),15000);
      try{const r=await fetch('https://api.postcodes.io/postcodes/'+encodeURIComponent(String(h.postcode).replace(/\s+/g,'')),{signal:ctrl.signal});if(!r.ok)throw Error('Postcode lookup HTTP '+r.status);const d=await r.json();lat=Number(d.result?.latitude);lon=Number(d.result?.longitude);if(!Number.isFinite(lat)||!Number.isFinite(lon))throw Error('Postcode could not be geocoded');return {lat,lon}}finally{clearTimeout(timeout)}
    }
    $('optout-expansion-calculate').addEventListener('click',async()=>{
      const h=filtered[Number(select.value)],out=$('optout-expansion-result'),btn=$('optout-expansion-calculate');if(!h){set('optout-expansion-status','No candidate selected.');return}
      btn.disabled=true;out.replaceChildren();set('optout-expansion-status','Calculating 30-minute catchment for '+h.name+'...');
      try{
        const loc=await coordinates(h);
        const query={locations:[loc],costing:'auto',contours:[{time:30}],polygons:true};
        const url='https://valhalla1.openstreetmap.de/isochrone?json='+encodeURIComponent(JSON.stringify(query));
        const ctrl=new AbortController(),timeout=setTimeout(()=>ctrl.abort(),25000);let response;
        try{response=await fetch(url,{signal:ctrl.signal})}finally{clearTimeout(timeout)}
        if(!response.ok)throw Error('Valhalla HTTP '+response.status);
        const d=await response.json();if(d?.type!=='FeatureCollection'||!Array.isArray(d.features)||!d.features.length)throw Error('Invalid routing response');
        const gs=d.features.map(f=>f.geometry);if(gs.some(g=>!['Polygon','MultiPolygon'].includes(g?.type)))throw Error('Routing response has no valid polygons');
        const pts=points();const gained=classified.filter(r=>r.band>1&&pts.has(String(r.code))&&gs.some(g=>inside(pts.get(String(r.code)),g)));
        const addedPop=gained.reduce((n,r)=>n+r.population,0),addedCases=gained.reduce((n,r)=>n+r.expectedCases,0);
        const totalPop=classified.reduce((n,r)=>n+r.population,0),totalCases=classified.reduce((n,r)=>n+r.expectedCases,0);
        const head=['New MSOAs ≤30 min','Additional included residents','Additional modelled CHB cases','Population coverage increase (percentage points)','CHB burden coverage increase (percentage points)'];
        table(out,head,[[fmt(gained.length),fmt(addedPop),fmt(addedCases),pct(totalPop?100*addedPop/totalPop:NaN),pct(totalCases?100*addedCases/totalCases:NaN)]]);
        const b=document.createElement('button');b.type='button';b.className='secondary-button';b.textContent='Download newly covered MSOAs';out.appendChild(b);
        b.addEventListener('click',()=>download('optout_expansion_new_msoas.csv',['MSOA','Code','Local Authority','Included population','Expected CHB cases'],gained.map(r=>[r.name,r.code,r.laName,r.population,r.expectedCases])));
        set('optout-expansion-status','Scenario for '+h.name+'. Modelled catchment only; not live traffic or predicted diagnoses.');
      }catch(e){set('optout-expansion-status','Unable to calculate: '+e.message+'. The public routing or postcode service may be unavailable.');}finally{btn.disabled=false}
    });
  }
  async function init(){if(ready||typeof state==='undefined'||!state.dataLoaded||!state.nationalSummary?.length||!state.geojson)return false;ready=true;try{const pts=points();const gs=await Promise.all(TIMES.map(coverage));TIMES.forEach((t,i)=>geometries[t]=gs[i]);rows=state.nationalSummary;classified=rows.filter(r=>pts.has(String(r.code))).map(r=>{const p=pts.get(String(r.code));let band=4;for(let i=0;i<TIMES.length;i++){if(inside(p,gs[i])){band=i;break}}return {...r,band}});if(!classified.length)throw Error('No matched MSOA points');renderNational();renderRegional();renderGaps();renderScatter();await Promise.all([renderHospitals(),renderExpansion()]);if(classified.length!==rows.length){$('optout-national-coverage').insertAdjacentHTML('beforeend','<p class="help-text">Warning: '+fmt(rows.length-classified.length)+' MSOAs could not be assigned a representative point and were excluded.</p>')}console.info('HepBMap opt-out dashboard ready:',classified.length,'MSOAs');return true}catch(e){console.error('Opt-out dashboard:',e);set('optout-national-coverage','Unable to calculate coverage: '+e.message);return true}}
  document.addEventListener('DOMContentLoaded',()=>{let tries=0;const timer=setInterval(()=>{tries++;if(typeof state!=='undefined'&&state.dataLoaded&&state.nationalSummary?.length){clearInterval(timer);init()}else if(tries>=120){clearInterval(timer);set('optout-national-coverage','Main HepBMap data did not become available.')}},500)});
})();
