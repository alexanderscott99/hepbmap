"use strict";
/* HepBMap Map Settings: reorganises EXISTING controls without cloning them.
   Load after A&E coverage panel. Replaces hepbmap_unified_map_controls.js. */
(() => {
  let installed = false;
  const style = document.createElement('style');
  style.textContent = `
    #map .leaflet-top.leaflet-right { z-index: 1200 !important; }
    #map .ae-right-wrapper { z-index: 1201 !important; }
    #map .leaflet-bottom.leaflet-right { z-index: 400 !important; }
    #hepbmap-ae-control.ae-right-panel {width: min(480px, calc(100vw - 40px)) !important;
      max-width:min(480px, calc(100vw - 40px)) !important;max-height:75vh;overflow:auto;
      background:#fff;color:#1f2937;box-sizing:border-box;}
    #hepbmap-ae-control .hb-section {border:1px solid #d6dee8;border-radius:8px;margin:7px 0;background:#fff;}
    #hepbmap-ae-control .hb-section > summary {cursor:pointer;font-weight:650;padding:11px 12px;background:#f1f5f9;list-style-position:inside;}
    #hepbmap-ae-control .hb-section > .hb-content {padding:10px 12px;display:grid;gap:9px;min-width:0;}
    #hepbmap-ae-control .hb-content select,#hepbmap-ae-control .hb-content input:not([type=checkbox]),
    #hepbmap-ae-control .hb-content button {max-width:100%;box-sizing:border-box;}
    #hepbmap-ae-control .hb-content .checkbox-item {max-width:100%;overflow-wrap:anywhere;}
    #hepbmap-ae-control .hb-export button {width:100%;padding:9px;cursor:pointer;}
    #hepbmap-ae-control .hb-export p {font-size:11px;line-height:1.4;color:#475569;margin:3px 0;}
    #hepbmap-ae-control .hb-export [aria-live] {font-size:12px;}
    #map .leaflet-control-container .ae-control-toggle {font-weight:700;}
  `;
  document.head.appendChild(style);
  const id = name => document.getElementById(name);
  const section = (title, open = false) => {
    const details=document.createElement('details');details.className='hb-section';details.open=open;
    const summary=document.createElement('summary');summary.textContent=title;details.appendChild(summary);
    const body=document.createElement('div');body.className='hb-content';details.appendChild(body);
    return {details,body};
  };
  const groupOf = element => {
    if(!element)return null;
    // Find the closest label/control wrapper without capturing the entire sidebar.
    let node=element;
    for(let i=0;i<3 && node.parentElement;i++){
      if(node.parentElement.matches('.control-group,.form-group,.filter-group,.setting-group'))return node.parentElement;
      node=node.parentElement;
    }
    return element.parentElement;
  };
  function addUnique(body, nodes, used) {
    for(const node of nodes){
      if(!node || used.has(node))continue;
      if([...used].some(other=>other.contains(node)))continue;
      if(node.contains(id('map')) || node.contains(id('hepbmap-ae-control')))continue;
      used.add(node);body.appendChild(node);
    }
  }
  function moveIds(body, names, used) {
    addUnique(body,names.map(name=>groupOf(id(name))),used);
  }
  function downloadBlob(blob,filename){
    const url=URL.createObjectURL(blob),a=document.createElement('a');
    a.href=url;a.download=filename;document.body.appendChild(a);a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),3000);
  }
  let captureLib=null;
  async function getCaptureLibrary(){
    if(window.html2canvas)return window.html2canvas;
    if(captureLib)return captureLib;
    captureLib=new Promise((resolve,reject)=>{
      const script=document.createElement('script');
      script.src='https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js';
      script.onload=()=>window.html2canvas?resolve(window.html2canvas):reject(new Error('Capture library unavailable'));
      script.onerror=()=>reject(new Error('Image capture library blocked by network'));
      document.head.appendChild(script);
    });
    return captureLib;
  }
  function wait(ms){return new Promise(resolve=>setTimeout(resolve,ms));}
  async function exportMap(full,status){
    const map=typeof state!=='undefined'?state.map:null;
    if(!map){status.textContent='Map is not ready.';return;}
    const buttonParent=status.parentElement;
    const buttons=[...buttonParent.querySelectorAll('button')];
    buttons.forEach(b=>b.disabled=true);
    const oldCenter=map.getCenter(),oldZoom=map.getZoom();
    const panel=id('hepbmap-ae-control');
    const wrapper=panel?.closest('.ae-right-wrapper');
    const previousDisplay=wrapper?.style.display;
    try{
      status.textContent='Preparing map image…';
      if(full){
        const bounds=state.geoLayer?.getBounds?.();
        if(!bounds?.isValid())throw new Error('Map boundaries unavailable');
        map.fitBounds(bounds,{animate:false,padding:[10,10]});
        await wait(1200);
      }
      if(wrapper)wrapper.style.display='none';
      const capture=await getCaptureLibrary();
      const canvas=await capture(map.getContainer(),{
        useCORS:true,allowTaint:false,backgroundColor:'#ffffff',logging:false,
        scale:Math.min(2,window.devicePixelRatio||1)
      });
      const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
      if(!blob)throw new Error('Could not encode PNG');
      downloadBlob(blob,full?'HepBMap_full_extent.png':'HepBMap_current_view.png');
      status.textContent='PNG downloaded. Check that map tiles and legend are visible.';
    }catch(error){
      status.textContent='Could not export map: '+error.message+'. External map tiles or image-capture scripts may be blocked by browser security.';
    }finally{
      if(wrapper)wrapper.style.display=previousDisplay||'';
      if(full)map.setView(oldCenter,oldZoom,{animate:false});
      buttons.forEach(b=>b.disabled=false);
    }
  }
  function install(){
    if(installed)return true;
    const map=id('map'),box=id('hepbmap-ae-control');
    if(!map||!box||!box.closest('.ae-right-wrapper'))return false;
    const right=box.closest('.ae-right-wrapper');
    const toggle=right.querySelector('.ae-control-toggle');
    if(toggle)toggle.textContent='Map settings ▾';
    // Remove the previous broad wrapper but preserve its children.
    const old=id('hepbmap-map-filters');
    const legacy=old?[...old.children].filter(x=>x.tagName!=='SUMMARY'):[];
    const used=new Set();
    const sections=[];
    const finder=section('Find an MSOA');
    moveIds(finder.body,['authority-select','msoa-checkbox-list','msoa-selection-summary','select-all-msoas','clear-all-msoas'],used);
    sections.push(finder);
    const metrics=section('Map metrics',true);
    moveIds(metrics.body,['metric-select','threshold-select','top-n-select'],used);
    sections.push(metrics);
    const countries=section('Country of birth');
    moveIds(countries.body,['country-checkbox-list','select-all-countries','clear-all-countries'],used);
    sections.push(countries);
    const emergency=section('Emergency departments');
    // Preserve existing A&E inputs and their event handlers by moving nodes.
    const existing=[...box.children].filter(x=>x!==old && !x.classList.contains('hb-section'));
    existing.forEach(x=>emergency.body.appendChild(x));
    sections.push(emergency);
    const appearance=section('Map appearance');
    moveIds(appearance.body,['palette-select','scale-type-select','reverse-palette','opacity-range','border-range'],used);
    sections.push(appearance);
    const exportSection=section('Save map image');
    exportSection.body.classList.add('hb-export');
    const p=document.createElement('p');
    p.textContent='Save the map currently on screen, or temporarily zoom out to the full England and Wales extent.';
    const view=document.createElement('button');view.type='button';view.textContent='Download current view (PNG)';
    const full=document.createElement('button');full.type='button';full.textContent='Download full map (PNG)';
    const status=document.createElement('p');status.setAttribute('aria-live','polite');
    view.addEventListener('click',()=>exportMap(false,status));
    full.addEventListener('click',()=>exportMap(true,status));
    exportSection.body.append(p,view,full,status);sections.push(exportSection);
    // Move any remaining controls from the old sidebar without dropping content.
    if(old){
      for(const node of legacy){
        if(node.childNodes.length && !used.has(node) && ![...used].some(u=>node.contains(u)) && !node.contains(map)){
          const misc=sections.find(s=>s.details.dataset.misc==='true')||section('Other map options');
          misc.details.dataset.misc='true';
          if(!sections.includes(misc))sections.push(misc);
          misc.body.appendChild(node);
        }
      }
      old.remove();
    }
    sections.forEach(s=>box.appendChild(s.details));
    // Keep all unrecognised existing controls visible rather than silently hiding them.
    const tab=id('map-tab');
    if(tab){
      const sidebar=[...tab.querySelectorAll('aside,.sidebar,.map-sidebar')].find(n=>!n.contains(map)&&!n.contains(box));
      if(sidebar && sidebar.querySelector('input,select,button'))sidebar.style.display='';
    }
    // Hide original sidebar only if its essential controls are now in the panel.
    const authority=id('authority-select'),country=id('country-checkbox-list');
    if(authority && country && box.contains(authority) && box.contains(country)){
      const tab=id('map-tab');
      const sidebar=[...tab.querySelectorAll('aside,.sidebar,.map-sidebar')].find(n=>!n.contains(map)&&!n.contains(box));
      if(sidebar){sidebar.style.display='none';}
    }
     const mapLayout = map.parentElement;

if (mapLayout) {
  mapLayout.style.width = "100%";
  mapLayout.style.maxWidth = "100%";
  mapLayout.style.minWidth = "0";
}

const mapContainer = document.getElementById("map");

if (mapContainer) {
  mapContainer.style.width = "100%";
  mapContainer.style.maxWidth = "100%";
}

setTimeout(() => {
  if (state.map) {
    state.map.invalidateSize();
  }
}, 200);

    installed=true;
    setTimeout(()=>{if(state.map)state.map.invalidateSize();},150);
    return true;
  }
  document.addEventListener('DOMContentLoaded',()=>{
    let tries=0;
    const timer=setInterval(()=>{tries++;if(install()||tries>=90)clearInterval(timer);},400);
  });
})();
