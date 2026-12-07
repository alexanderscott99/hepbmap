"use strict";

/* HepBMap: ED opt-out BBV testing coverage
 * Source register: 7 December 2026
 * 89 mapped participating EDs
 */

(() => {
  const times = [15, 30, 45, 60];
  let bbvLayer = null;

  function initialise() {
    const box = document.getElementById("hepbmap-ae-control");

    if (!box || !window.L ||
        typeof state === "undefined" || !state.map) {
      return false;
    }

    if (document.getElementById("bbv-coverage-panel")) {
      return true;
    }

    const map = state.map;

    const panel = document.createElement("section");
    panel.id = "bbv-coverage-panel";

    panel.style.cssText = `
      border-top: 2px solid #2563eb;
      margin-top: 14px;
      padding-top: 12px;
      display: grid;
      gap: 8px;
    `;

    panel.innerHTML = `
      <strong>ED opt-out BBV testing coverage</strong>

      <small>
        Driving-time coverage from 89 mapped emergency
        departments reported as offering opt-out BBV testing
        (7 December 2026).
      </small>

      <label for="bbv-time">Driving time</label>
      <select id="bbv-time">
        <option value="15">15 minutes</option>
        <option value="30" selected>30 minutes</option>
        <option value="45">45 minutes</option>
        <option value="60">60 minutes</option>
      </select>

      <label for="bbv-mode">Show areas</label>
      <select id="bbv-mode">
        <option value="covered">
          Within driving-time coverage
        </option>
        <option value="uncovered">
          Outside driving-time coverage
        </option>
      </select>

      <button type="button" id="bbv-show">
        Show BBV testing coverage
      </button>

      <button type="button" id="bbv-clear">
        Clear BBV testing coverage
      </button>

      <small id="bbv-status" aria-live="polite">
        Select a driving time and coverage type.
      </small>
    `;

    box.appendChild(panel);

    const timeSelect = panel.querySelector("#bbv-time");
    const modeSelect = panel.querySelector("#bbv-mode");
    const showButton = panel.querySelector("#bbv-show");
    const clearButton = panel.querySelector("#bbv-clear");
    const status = panel.querySelector("#bbv-status");

    for (const element of [
      timeSelect, modeSelect, showButton, clearButton
    ]) {
      element.style.cssText =
        "width:100%;max-width:100%;box-sizing:border-box;padding:7px;";
    }

    showButton.addEventListener("click", async () => {
      const time = Number(timeSelect.value);
      const mode = modeSelect.value;

      showButton.disabled = true;
      status.textContent = "Loading BBV coverage...";

      try {
      const path =
  `data/ae_coverage/ae_bbc_coverage/${mode}_${time}min.geojson`;

        const response = await fetch(path, {
          cache: "no-cache"
        });

        if (!response.ok) {
          throw new Error(`File unavailable: HTTP ${response.status}`);
        }

        const data = await response.json();

        if (
          data.type !== "FeatureCollection" ||
          !Array.isArray(data.features) ||
          data.features.length !== 1
        ) {
          throw new Error("Invalid GeoJSON");
        }

        const meta = data.features[0].properties || {};

        if (
          Number(meta.threshold_minutes) !== time ||
          meta.coverage_type !== mode ||
          Number(meta.hospital_count) !== 89 ||
          meta.routing_engine !== "Valhalla"
        ) {
          throw new Error("Coverage metadata mismatch");
        }

        const newLayer = L.geoJSON(data, {
          style: {
            color: mode === "covered" ? "#2563eb" : "#dc2626",
            fillColor: mode === "covered" ? "#3b82f6" : "#ef4444",
            weight: 1.5,
            opacity: 0.9,
            fillOpacity: 0.35
          },
          interactive: false
        });

        if (bbvLayer) {
          map.removeLayer(bbvLayer);
        }

        bbvLayer = newLayer.addTo(map);
        bbvLayer.bringToFront();

        status.textContent =
          `${time}-minute ${mode} coverage from 89 EDs. ` +
          "Modelled driving times, not live traffic.";

      } catch (error) {
        status.textContent =
          "Unable to display BBV coverage: " + error.message;
      } finally {
        showButton.disabled = false;
      }
    });

    clearButton.addEventListener("click", () => {
      if (bbvLayer) {
        map.removeLayer(bbvLayer);
        bbvLayer = null;
      }

      status.textContent = "BBV coverage hidden.";
    });

    return true;
  }

  document.addEventListener("DOMContentLoaded", () => {
    let attempts = 0;

    const timer = setInterval(() => {
      attempts++;

      if (initialise() || attempts >= 90) {
        clearInterval(timer);
      }
    }, 500);
  });
})();
