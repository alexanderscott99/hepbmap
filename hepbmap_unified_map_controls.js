"use strict";
/* HepBMap unified map controls: move the existing left sidebar's controls
 * into the existing top-right A&E dropdown, preserving event listeners.
 * Include AFTER all other scripts, especially the A&E coverage panel.
 */
(() => {
  const css = document.createElement('style');
  css.textContent = `
    #map .leaflet-top.leaflet-right {z-index: 1200 !important;}
    #map .ae-right-wrapper {position:relative;z-index:1201 !important;}
    #map .ae-right-wrapper #hepbmap-ae-control {max-height: min(75vh,650px);overflow:auto;}
    #map .leaflet-bottom.leaflet-right {z-index: 450 !important;}
    #hepbmap-map-filters {border-bottom:1px solid #cbd5e1;padding-bottom:10px;margin-bottom:12px;}
    #hepbmap-map-filters > summary {font-weight:700;cursor:pointer;padding:5px 0;}
    #hepbmap-map-filters input, #hepbmap-map-filters select {max-width:100%;box-sizing:border-box;}
    #hepbmap-map-filters button {max-width:100%;}
    #hepbmap-ae-control .ae-coverage-panel {position:relative;z-index:2;}
    @media (max-width: 640px) {#map .ae-right-wrapper #hepbmap-ae-control {max-height:55vh;}}
  `;
  document.head.appendChild(css);
  let done = false;
  function attach() {
    if(done) return true;
    const tab=document.getElementById('map-tab');
    const map=document.getElementById('map');
    const box=document.getElementById('hepbmap-ae-control');
    const right=document.querySelector('#map .ae-right-wrapper');
    if(!tab||!map||!box||!right||!right.contains(box))return false;
    // Find the narrow sidebar by the MSOA name/code selector, rather than
    // the map metric dropdown (which belongs to the wider map pane).
    const anchors=[...tab.querySelectorAll('input,select')].filter(e =>
      /msoa|authority|geograph/i.test((e.id||'')+' '+(e.getAttribute('aria-label')||'')) &&
      !map.contains(e) && !box.contains(e));
    const anchor=anchors[0];
    if(!anchor)return false;
    // Ascend until the parent also contains the Leaflet map. The current
    // element is then the sidebar branch, provided it does not contain map.
    let sidebar=anchor;
    while(sidebar.parentElement && sidebar.parentElement!==tab && !sidebar.parentElement.contains(map)){
      sidebar=sidebar.parentElement;
    }
    if(!sidebar||sidebar===tab||sidebar.contains(map)||sidebar.contains(box))return false;
    // Avoid moving the whole tab or a broad two-column wrapper.
    if(sidebar.querySelector('#map') || sidebar.querySelector('.leaflet-container'))return false;
    const filters=document.createElement('details');
    filters.id='hepbmap-map-filters';
    const summary=document.createElement('summary');summary.textContent='Map filters and settings';
    filters.appendChild(summary);
    // Move nodes, rather than cloning: existing handlers and state survive.
    while(sidebar.firstChild)filters.appendChild(sidebar.firstChild);
    box.insertBefore(filters,box.firstChild);
    sidebar.style.display='none';
    // Only collapse the sidebar's containing layout if its parent has the
    // map in another branch. Never remove the map or change map dimensions.
    const parent=sidebar.parentElement;
    if(parent && parent.contains(map)){
      if(getComputedStyle(parent).display.includes('grid'))parent.style.gridTemplateColumns='minmax(0,1fr)';
      else if(getComputedStyle(parent).display.includes('flex'))sidebar.style.flex='0 0 0';
    }
    done=true;
    window.setTimeout(()=>{if(window.state?.map)window.state.map.invalidateSize();},150);
    return true;
  }
  document.addEventListener('DOMContentLoaded',()=>{
    let attempts=0;
    const timer=setInterval(()=>{attempts++;if(attach()||attempts>=60)clearInterval(timer);},500);
  });
})();
