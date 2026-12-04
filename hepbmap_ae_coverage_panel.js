"use strict";
/* A&E map panel and nationwide coverage viewer.
 * Loads only validated precomputed GeoJSON; never fabricates travel times.
 * Include after hepbmap_ae_overlay.js.
 */
(() => {
  let panel = null, control = null, layer = null, mapRef = null;
  const minutes = [15, 30, 45, 60];
  const fileFor = (time, mode) => `data/ae_coverage/${mode}_${time}min.geojson`;
  const elt = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };
  const styles = document.createElement('style');
  styles.textContent = `
    #hepbmap-ae-control.ae-right-panel {
      width: 288px !important; max-width: min(288px, calc(100vw - 45px)) !important;
      max-height: min(72vh, 620px); overflow-y: auto; margin: 0;
      padding: 12px; background: #fff; color: #1f2937; border: 1px solid #cbd5e1;
      border-radius: 8px; box-shadow: 0 3px 14px rgba(0,0,0,.16);
      box-sizing: border-box; font-size: 12px; line-height: 1.4;
    }
    #hepbmap-ae-control.ae-right-panel input[type=range],
    #hepbmap-ae-control.ae-right-panel select,
    #hepbmap-ae-control.ae-right-panel button {max-width:100%; box-sizing:border-box;}
    #hepbmap-ae-control.ae-right-panel button {white-space:normal;}
    #hepbmap-ae-control .ae-coverage-panel {border-top:1px solid #cbd5e1;margin-top:12px;padding-top:10px;display:grid;gap:7px;}
    #hepbmap-ae-control .ae-coverage-panel label {font-weight:600;}
    #hepbmap-ae-control .ae-coverage-panel select,
    #hepbmap-ae-control .ae-coverage-panel button {width:100%;padding:6px;}
    #hepbmap-ae-control .ae-coverage-panel small {color:#475569;}
    .ae-control-toggle {background:white;color:#1e293b;border:1px solid #94a3b8;
      padding:7px 10px;border-radius:6px;font-weight:600;cursor:pointer;}
    .ae-control-toggle:focus-visible, #hepbmap-ae-control button:focus-visible,
    #hepbmap-ae-control select:focus-visible {outline:3px solid #2563eb;outline-offset:2px;}
    @media(max-width:640px){#hepbmap-ae-control.ae-right-panel {max-height:50vh;}}
  `;
  document.head.appendChild(styles);

  async function displayCoverage(time, mode, status) {
    if (!mapRef) return;
    if (layer) { mapRef.removeLayer(layer); layer = null; }
    status.textContent = 'Checking validated driving-time coverage data...';
    try {
      const path = fileFor(time, mode);
      const response = await fetch(path, {cache:'no-cache'});
      if (!response.ok) throw new Error('Coverage file not published');
      const data = await response.json();
      const meta = data.metadata || {};
      if (data.type !== 'FeatureCollection' || !Array.isArray(data.features) || !data.features.length ||
          meta.travel_time_minutes !== time || meta.coverage_type !== mode ||
          meta.validation_status !== 'complete' ||
          !Number.isInteger(meta.hospital_count) || meta.hospital_count < 1 ||
          !meta.road_network_source || !meta.calculation_date) {
        throw new Error('Coverage data are incomplete or lack validation metadata');
      }
      layer = L.geoJSON(data, {
        style: {
          color: mode === 'uncovered' ? '#b91c1c' : '#047857',
          fillColor: mode === 'uncovered' ? '#ef4444' : '#34d399',
          weight: 1, opacity: .65, fillOpacity: .34
        },
        interactive: false
      }).addTo(mapRef);
      status.textContent = `${time}-minute ${mode} areas; ${meta.hospital_count} hospitals; calculated ${meta.calculation_date}. Exploratory model, not live traffic.`;
    } catch (error) {
      status.textContent = `Nationwide ${time}-minute ${mode} coverage is not yet available. Validated road-network polygons must be generated and uploaded before this view can be displayed.`;
    }
  }

  function createCoverageSection(box) {
    if (box.querySelector('.ae-coverage-panel')) return;
    const area = elt('section','ae-coverage-panel');
    const title = elt('strong',null,'Nationwide A&E driving-time coverage');
    const description = elt('small',null,'Show where at least one mapped A&E is reachable within a selected driving time, or where none is reachable. Requires precomputed, validated road-network coverage files.');
    const timeLabel = elt('label',null,'Driving time');
    const timeSelect = elt('select'); timeSelect.setAttribute('aria-label','Driving time');
    minutes.forEach(n => {
      const opt = elt('option',null,`${n} minutes`);opt.value = n;
      if (n === 30) opt.selected = true;
      timeSelect.appendChild(opt);
    });
    const modeLabel = elt('label',null,'Show areas');
    const modeSelect = elt('select');modeSelect.setAttribute('aria-label','Coverage type');
    [['uncovered','Outside all A&E driving-time areas'],['covered','Within at least one A&E driving-time area']].forEach(([value,label])=>{
      const opt=elt('option',null,label);opt.value=value;modeSelect.appendChild(opt);
    });
    const show = elt('button',null,'Show nationwide coverage');show.type='button';
    const clear = elt('button',null,'Clear nationwide coverage');clear.type='button';
    const status = elt('small');status.setAttribute('aria-live','polite');
    status.textContent = 'Nationwide coverage polygons have not yet been generated. This control will not guess uncovered areas.';
    show.addEventListener('click',()=>displayCoverage(Number(timeSelect.value),modeSelect.value,status));
    clear.addEventListener('click',()=>{
      if (layer && mapRef) mapRef.removeLayer(layer);
      layer = null;status.textContent='Nationwide coverage hidden.';
    });
    area.append(title,description,timeLabel,timeSelect,modeLabel,modeSelect,show,clear,status);
    box.appendChild(area);
  }

  function attach() {
    const box = document.getElementById('hepbmap-ae-control');
    if (!box || !window.L || typeof state === 'undefined' || !state.map) return;
    if (control) return;
    mapRef = state.map;
    // Move the existing A&E controls into a Leaflet top-right control.
    // This does not change the page's grid or map dimensions.
    control = L.control({position:'topright'});
    control.onAdd = () => {
      const wrapper = L.DomUtil.create('div','ae-right-wrapper');
      const toggle = elt('button','ae-control-toggle','A&E options ▾');
      toggle.type='button';toggle.setAttribute('aria-expanded','false');
      box.classList.add('ae-right-panel');
      box.style.display='none';
      toggle.addEventListener('click',()=>{
        const expanded=box.style.display==='none';
        box.style.display=expanded?'block':'none';
        toggle.setAttribute('aria-expanded',String(expanded));
        toggle.textContent=expanded?'A&E options ▴':'A&E options ▾';
      });
      createCoverageSection(box);
      wrapper.append(toggle,box);
      L.DomEvent.disableClickPropagation(wrapper);
      L.DomEvent.disableScrollPropagation(wrapper);
      return wrapper;
    };
    control.addTo(mapRef);
  }
  document.addEventListener('DOMContentLoaded',()=>{
    // App initialises asynchronously, so retry until the map and A&E control exist.
    let tries=0;
    const timer=setInterval(()=>{
      attach();tries++;
      if (control || tries >= 90) clearInterval(timer);
    },500);
  });
})();
