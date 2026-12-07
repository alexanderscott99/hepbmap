"use strict";

/* HepBMap: Reported ED opt-out BBV testing sites
 * Source date: 7 December 2026
 * Independent marker layer for 89 sites.
 */

(() => {
  let hbvMarkers = null;
  let hbvSites = null;
  let loading = null;

  function initialise() {
    const box = document.getElementById("hepbmap-ae-control");

    if (!box || !window.L ||
        typeof state === "undefined" || !state.map) {
      return false;
    }

    if (document.getElementById("show-hbv-optout")) {
      return true;
    }

    const original = document.getElementById("show-ae-departments");

    if (!original) return false;

    const label = document.createElement("label");
    label.style.cssText =
      "display:flex;align-items:center;gap:8px;cursor:pointer;" +
      "font-weight:600;margin-top:10px;";

    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.id = "show-hbv-optout";

    const text = document.createTextNode(
      "Show A&E departments offering opt-out BBV testing"
    );

    label.append(checkbox, text);

    // Insert immediately below existing A&E checkbox
    original.closest("label").after(label);

    const status = document.createElement("small");
    status.style.cssText =
      "display:block;margin-top:5px;font-size:12px;";
    status.setAttribute("aria-live", "polite");

    label.after(status);

    checkbox.addEventListener("change", async () => {
      const map = state.map;

      if (!checkbox.checked) {
        if (hbvMarkers) map.removeLayer(hbvMarkers);
        status.textContent = "BBV testing markers hidden.";
        return;
      }

      if (hbvMarkers) {
        hbvMarkers.addTo(map);
        status.textContent =
          `Showing ${hbvMarkers.getLayers().length} BBV testing sites.`;
        return;
      }

      if (loading) return;

      status.textContent = "Loading BBV testing sites...";

      loading = (async () => {
        const response = await fetch(
          "data/ae_hbv_optout_sites.json",
          { cache: "no-cache" }
        );

        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }

        hbvSites = await response.json();

        if (!Array.isArray(hbvSites)) {
          throw new Error("Invalid hospital dataset");
        }

        hbvMarkers = L.layerGroup();

        for (const site of hbvSites) {
          const lat = Number(site.latitude);
          const lon = Number(site.longitude);

          if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
            continue;
          }

          const marker = L.circleMarker([lat, lon], {
            radius: 7,
            color: "#ffffff",
            weight: 1.5,
            fillColor: "#16a34a",
            fillOpacity: 0.95
          });

          const popup = document.createElement("div");

          const title = document.createElement("strong");
          title.textContent = site.name || "A&E department";

          const details = document.createElement("p");
          details.textContent =
            `${site.postcode || ""} | Reported ED opt-out BBV testing`;

          popup.append(title, details);

          marker.bindPopup(popup);
          hbvMarkers.addLayer(marker);
        }

        if (checkbox.checked) {
          hbvMarkers.addTo(map);
        }

        status.textContent =
          `Showing ${hbvMarkers.getLayers().length} ` +
          "reported BBV testing sites.";

      })()
        .catch(error => {
          status.textContent =
            "Unable to load BBV testing markers: " + error.message;
          checkbox.checked = false;
        })
        .finally(() => {
          loading = null;
        });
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
