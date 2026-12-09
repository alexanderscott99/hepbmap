"use strict";

/* ============================================================
   HEPBMAP REGIONAL ANALYSIS
   England's nine ONS regions
   ============================================================ */

(function () {

  let regionalMap = null;
  let regionalLayer = null;

  async function initialiseRegionalMap() {

    const container = document.getElementById("regional-map");

    if (!container) {
      console.error("Regional map container not found.");
      return;
    }

    if (regionalMap) {
      regionalMap.invalidateSize();
      return;
    }

    regionalMap = L.map("regional-map", {
      minZoom: 5,
      maxZoom: 12,
      preferCanvas: true
    });

    L.tileLayer(
      "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",
      {
        attribution: "&copy; OpenStreetMap contributors",
        maxZoom: 19
      }
    ).addTo(regionalMap);

    try {

      const response = await fetch(
        "data/england_regions.geojson"
      );

      if (!response.ok) {
        throw new Error(
          `Regional GeoJSON unavailable: HTTP ${response.status}`
        );
      }

      const geojson = await response.json();

      if (
        geojson.type !== "FeatureCollection" ||
        !Array.isArray(geojson.features)
      ) {
        throw new Error("Invalid regional GeoJSON.");
      }
// ============================================================
// CALCULATE REGIONAL CHB ESTIMATES
// ============================================================

const lookupResponse = await fetch(
  "data/la_to_region.json",
  { cache: "no-store" }
);

if (!lookupResponse.ok) {
  throw new Error("Unable to load LA-to-region lookup.");
}

const laToRegion = await lookupResponse.json();

const regionalResults = new Map();

// Initialise all nine regions
geojson.features.forEach(feature => {

  const code = feature.properties.RGN21CD;

  regionalResults.set(code, {
    code,
    name: feature.properties.RGN21NM,
    population: 0,
    expectedCases: 0,
    prevalence: 0
  });

});

// Aggregate existing MSOA estimates
state.nationalSummary.forEach(msoa => {

  const regionInfo = laToRegion[msoa.laCode];

  if (!regionInfo) {
    return;
  }

  const region = regionalResults.get(
    regionInfo.regionCode
  );

  if (!region) {
    return;
  }

  region.population += msoa.population;
  region.expectedCases += msoa.expectedCases;

});

// Calculate regional prevalence
regionalResults.forEach(region => {

  region.prevalence =
    region.population > 0
      ? (region.expectedCases / region.population) * 100
      : 0;

});

console.log(
  "Regional CHB estimates:",
  Array.from(regionalResults.values())
);
      regionalLayer = L.geoJSON(geojson, {

        style: {
          fillColor: "#3182bd",
          fillOpacity: 0.6,
          color: "#ffffff",
          weight: 2
        },

        onEachFeature: function (feature, layer) {

          const regionName =
            feature.properties.RGN21NM;

          const regionCode =
            feature.properties.RGN21CD;

          layer.bindTooltip(regionName, {
            sticky: true
          });

      const region = regionalResults.get(regionCode);

layer.bindPopup(
  `<strong>${regionName}</strong><br><br>` +

  `Estimated CHB cases: <strong>${
    Math.round(region.expectedCases).toLocaleString("en-GB")
  }</strong><br>` +

  `Included population: ${
    Math.round(region.population).toLocaleString("en-GB")
  }<br>` +

  `Estimated CHB prevalence: <strong>${
    region.prevalence.toFixed(2)
  }%</strong>`
);

          layer.on("mouseover", function () {
            this.setStyle({
              weight: 3,
              fillOpacity: 0.85
            });
          });

          layer.on("mouseout", function () {
            regionalLayer.resetStyle(this);
          });

        }

      }).addTo(regionalMap);

      regionalMap.fitBounds(
        regionalLayer.getBounds()
      );
       setTimeout(() => {
  regionalMap.invalidateSize(true);
  regionalMap.fitBounds(regionalLayer.getBounds());
}, 500);

      console.log(
        "Regional map loaded:",
        geojson.features.length,
        "regions"
      );

    } catch (error) {

      console.error(
        "Could not load regional map:",
        error
      );

      container.textContent =
        "Unable to load regional boundaries: " +
        error.message;
    }
  }

  document.addEventListener(
    "DOMContentLoaded",
    function () {

      const regionsButton =
        document.querySelector(
          '[data-tab="regions"]'
        );

      if (!regionsButton) {
        return;
      }

      regionsButton.addEventListener(
        "click",
        function () {

          setTimeout(
            initialiseRegionalMap,
            150
          );

        }
      );

    }
  );

})();
