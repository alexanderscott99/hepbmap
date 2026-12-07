"use strict";
/* HepBMap A&E overlay. Load after app.js and other map add-ons.
 * Locations resolved at runtime using postcode centroids (postcodes.io).
 * This is a descriptive healthcare-site overlay, not a directory for emergencies.
 */
(() => {
  let sites=[],markers=null,loading=null;
  let radiusLayer=null,isoLayer=null,selectedSite=null;
  const box=document.createElement('div');
  box.id='hepbmap-ae-control';
  box.style.cssText='padding:12px;margin:12px 0;border:1px solid #cbd5e1;border-radius:8px;background:var(--card-bg,#fff);color:inherit;box-sizing:border-box;width:100%;max-width:100%;min-width:0;overflow-wrap:anywhere';
  const label=document.createElement('label');
  label.style.cssText='display:flex;align-items:center;gap:8px;cursor:pointer;font-weight:600';
  const check=document.createElement('input');check.type='checkbox';check.id='show-ae-departments';
  label.append(check,document.createTextNode('Show A&E departments'));
  const status=document.createElement('div');status.style.cssText='font-size:12px;margin-top:6px';status.setAttribute('aria-live','polite');
  status.textContent='England and Wales; locations shown at postcode centroids.';
  const radiusControls=document.createElement('div');
  radiusControls.style.cssText='margin-top:10px;display:grid;gap:5px';
  const ringLabel=document.createElement('label');
  const ringCheck=document.createElement('input');ringCheck.type='checkbox';ringCheck.id='show-ae-radius';
  ringLabel.append(ringCheck,document.createTextNode(' Show distance rings'));
  const rangeLabel=document.createElement('label');rangeLabel.htmlFor='ae-radius-miles';
  const radiusValue=document.createElement('strong');radiusValue.textContent='30 miles';
  rangeLabel.append(document.createTextNode('Radius: '),radiusValue);
  const range=document.createElement('input');range.type='range';range.id='ae-radius-miles';range.min='1';range.max='100';range.step='1';range.value='30';range.disabled=true;
  range.style.width='100%';
  const hint=document.createElement('small');hint.textContent='Straight-line radius (as the crow flies), not driving distance or travel time.';
  radiusControls.append(ringLabel,rangeLabel,range,hint);
  const isoControls=document.createElement('div');
  isoControls.style.cssText='margin-top:12px;display:grid;gap:6px';
  const isoHeading=document.createElement('strong');isoHeading.textContent='Driving-time isochrone';
  const isoHelp=document.createElement('small');isoHelp.textContent='Click an A&E marker to select a hospital, then calculate its reachable area. One hospital at a time.';
  const isoSelect=document.createElement('select');isoSelect.id='ae-iso-minutes';
  for(const minutes of [15,30,45,60]){const o=document.createElement('option');o.value=minutes;o.textContent=minutes+' minutes';if(minutes===30)o.selected=true;isoSelect.appendChild(o);}
  const isoButton=document.createElement('button');isoButton.type='button';isoButton.textContent='Show driving-time area';isoButton.disabled=true;
  const isoClear=document.createElement('button');isoClear.type='button';isoClear.textContent='Clear driving-time area';
  const isoStatus=document.createElement('small');isoStatus.setAttribute('aria-live','polite');isoStatus.textContent='No hospital selected.';
  isoControls.append(isoHeading,isoHelp,isoSelect,isoButton,isoClear,isoStatus);
  box.append(label,status,radiusControls,isoControls);
  isoSelect.style.cssText='width:100%;max-width:100%;box-sizing:border-box';
  for(const button of [isoButton,isoClear])button.style.cssText='width:100%;max-width:100%;box-sizing:border-box;white-space:normal;padding:7px 8px';
  const safeText=value=>String(value??'');
  function attach() {
    if (box.isConnected) return;
    // Full-width layout: controls belong inside the Map Settings dropdown.
    const settings=document.querySelector('#map-tab .map-settings-content');
    if(settings){
      let group=document.getElementById('ae-settings-group');
      if(!group){
        group=document.createElement('details');
        group.id='ae-settings-group';
        group.className='map-settings-group';
        const heading=document.createElement('summary');
        heading.textContent='A&E departments and driving times';
        const body=document.createElement('div');
        body.className='map-settings-group-body';
        group.append(heading,body);
        settings.appendChild(group);
      }
      group.querySelector('.map-settings-group-body').appendChild(box);
      box.style.margin='0';
      box.style.border='0';
      box.style.padding='0';
      return;
    }
    // Legacy layout fallback: attach beside existing geography controls.
    const anchor=document.getElementById('country-checkbox-list') || document.getElementById('authority-select');
    const map=document.getElementById('map');
    if(!anchor || !map)return;
    let sidebar=anchor.parentElement;
    while(sidebar && sidebar.parentElement && sidebar.parentElement.id!=='map-tab'){
      const parent=sidebar.parentElement;
      if(parent.contains(map))break;
      sidebar=parent;
    }
    if(sidebar && !sidebar.contains(map))sidebar.appendChild(box);
  }
  async function geocode(sites) {
    const missing=sites.filter(x=>!(Number.isFinite(x.latitude)&&Number.isFinite(x.longitude))&&x.postcode);
    const byPost=new Map();
    for(let i=0;i<missing.length;i+=95){
      const batch=missing.slice(i,i+95);
      const unique=[...new Set(batch.map(x=>x.postcode.toUpperCase().replace(/\s+/g,'')))];
      const response=await fetch('https://api.postcodes.io/postcodes',{
        method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({postcodes:unique})
      });
      if(!response.ok)throw new Error('Postcode lookup returned '+response.status);
      const data=await response.json();
      for(const item of data.result||[]) {
        if(item.result && Number.isFinite(item.result.latitude)&&Number.isFinite(item.result.longitude)){
          byPost.set(item.query.toUpperCase().replace(/\s+/g,''),item.result);
        }
      }
    }
    for(const site of missing){
      const found=byPost.get(site.postcode.toUpperCase().replace(/\s+/g,''));
      if(found){site.latitude=found.latitude;site.longitude=found.longitude;}
    }
  }
  function updateRings() {
    if(typeof state==='undefined'||!state.map||!window.L)return;
    if(radiusLayer){state.map.removeLayer(radiusLayer);radiusLayer=null;}
    range.disabled=!(check.checked&&ringCheck.checked);
    if(!check.checked||!ringCheck.checked||!markers)return;
    const metres=Number(range.value)*1609.344;
    radiusLayer=L.layerGroup();
    for(const marker of markers.getLayers()){
      const point=marker.getLatLng();
      L.circle(point,{radius:metres,color:'#2563eb',weight:1,opacity:.55,fillColor:'#2563eb',fillOpacity:.035,interactive:false}).addTo(radiusLayer);
    }
    radiusLayer.addTo(state.map);
  }
  ringCheck.addEventListener('change',updateRings);
  range.addEventListener('input',()=>{radiusValue.textContent=range.value+' miles';updateRings();});
  function clearIso() {
    if(isoLayer&&typeof state!=='undefined'&&state.map)state.map.removeLayer(isoLayer);
    isoLayer=null;
  }
  isoClear.addEventListener('click',()=>{clearIso();isoStatus.textContent='Driving-time area cleared.';});
  isoButton.addEventListener('click',async()=>{
    if(!selectedSite||!check.checked)return;
    clearIso();isoButton.disabled=true;
    const mins=Number(isoSelect.value);
    isoStatus.textContent='Calculating '+mins+'-minute driving-time area…';
    try {
      // Valhalla's public demonstration service is not guaranteed for production use.
      // No API key is embedded in the public GitHub Pages site.
      const query={locations:[{lat:selectedSite.latitude,lon:selectedSite.longitude}],costing:'auto',contours:[{time:mins}],polygons:true};
      const url='https://valhalla1.openstreetmap.de/isochrone?json='+encodeURIComponent(JSON.stringify(query));
      const controller=new AbortController();
      const timer=setTimeout(()=>controller.abort(),20000);
      let response;
      try {response=await fetch(url,{signal:controller.signal});}
      finally {clearTimeout(timer);}
      if(!response.ok)throw new Error('Routing service HTTP '+response.status);
      const geojson=await response.json();
      if(!geojson||!Array.isArray(geojson.features)||!geojson.features.length)throw new Error('No isochrone returned');
      isoLayer=L.geoJSON(geojson,{style:{color:'#2563eb',weight:2,opacity:0.9,fillColor:'#2563eb',fillOpacity:0.35}}).addTo(state.map);
      isoLayer.bringToFront();
      isoStatus.textContent=mins+'-minute modelled driving-time area for '+selectedSite.name+'. Not live traffic or emergency-response time.';
    }catch(error){
      isoStatus.textContent='Driving-time area unavailable ('+error.message+'). The public routing service may be blocked or rate-limited. Mile-radius rings remain available.';
    }finally{isoButton.disabled=false;}
  });
  async function enable() {
    if(!window.L||typeof state==='undefined'||!state.map){status.textContent='Map is not ready yet. Try again after it loads.';check.checked=false;return;}
    if(markers){markers.addTo(state.map);updateRings();status.textContent=`Showing ${markers.getLayers().length} postcode-based hospital markers.`;return;}
    if(loading)return loading;
    loading=(async()=>{
      status.textContent='Loading hospital list and postcode coordinates…';
      const res=await fetch('data/ae_departments_geocoded.json',{cache:'no-cache'});
      if(!res.ok)throw new Error('Cannot load data/ae_departments_geocoded.json');
      sites=await res.json();
      await geocode(sites);
      markers=L.layerGroup();
      for(const site of sites){
        if(!Number.isFinite(site.latitude)||!Number.isFinite(site.longitude))continue;
        const marker=L.circleMarker([site.latitude,site.longitude],{
          radius:6,weight:1.5,color:'#fff',fillColor:site.country==='Wales'?'#0d9488':'#2563eb',fillOpacity:.92
        });
        const popup=document.createElement('div');
        const title=document.createElement('strong');title.textContent=safeText(site.name);popup.appendChild(title);
        for(const text of [site.area,site.postcode,site.country,site.status]){
          if(!text)continue;
          popup.appendChild(document.createElement('br'));
          popup.appendChild(document.createTextNode(safeText(text)));
        }
        const note=document.createElement('small');note.textContent='Approximate postcode centroid, not A&E entrance. Check current NHS service information before travelling.';
        popup.append(document.createElement('br'),note);
        if(site.source_url){const link=document.createElement('a');link.href=site.source_url;link.target='_blank';link.rel='noopener noreferrer';link.textContent='Source';popup.append(document.createElement('br'),link);}
        marker.on('click',()=>{
          selectedSite=site;isoButton.disabled=false;
          isoStatus.textContent='Selected: '+site.name+'. Choose driving minutes and calculate.';
        });
        marker.bindPopup(popup);markers.addLayer(marker);
      }
      if(check.checked){markers.addTo(state.map);updateRings();}
      status.textContent=`Showing ${markers.getLayers().length} of ${sites.length} candidate A&E sites. ${sites.length-markers.getLayers().length} postcodes unresolved.`;
    })().catch(error=>{
      status.textContent='A&E markers could not load: '+error.message+'. The postcode service may be blocked; no inaccurate positions were substituted.';
      check.checked=false;
    }).finally(()=>{loading=null;});
    return loading;
  }
  check.addEventListener('change',()=>{
    if(check.checked)enable();else {if(markers&&typeof state!=='undefined'&&state.map)state.map.removeLayer(markers);clearIso();updateRings();status.textContent='A&E overlay hidden.';}
  });
  document.addEventListener('DOMContentLoaded',attach);
  // Map tab can be activated after DOMContentLoaded; retry safely.
  document.addEventListener('click',()=>{if(!box.isConnected)attach();});
})();
