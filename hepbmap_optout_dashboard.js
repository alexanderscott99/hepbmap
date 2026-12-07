"use strict";

/* ============================================================
   HEPBMAP A&E OPT-OUT TESTING DASHBOARD

   National coverage calculations
   Source register: 7 December 2026
   Participating EDs: 89

   Uses existing MSOA estimates and Valhalla isochrones.
   ============================================================ */

(() => {

  const TIMES = [15, 30, 45, 60];
  const SITE_COUNT = 89;

  const numberFormat = new Intl.NumberFormat("en-GB", {
    maximumFractionDigits: 0
  });

  const percentFormat = new Intl.NumberFormat("en-GB", {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1
  });

  function byId(id) {
    return document.getElementById(id);
  }

  function number(value) {
    return numberFormat.format(value);
  }

  function percent(value) {
    return percentFormat.format(value) + "%";
  }

  function setText(id, value) {
    const element = byId(id);

    if (element) {
      element.textContent = value;
    }
  }

  /* ----------------------------------------------------------
     POINT-IN-POLYGON CALCULATIONS
     ---------------------------------------------------------- */

  function pointInRing(point, ring) {

    const x = point[0];
    const y = point[1];

    let inside = false;

    for (
      let i = 0, j = ring.length - 1;
      i < ring.length;
      j = i++
    ) {

      const xi = ring[i][0];
      const yi = ring[i][1];

      const xj = ring[j][0];
      const yj = ring[j][1];

      const intersects =
        ((yi > y) !== (yj > y)) &&
        (
          x <
          (xj - xi) * (y - yi) /
          (yj - yi) + xi
        );

      if (intersects) {
        inside = !inside;
      }
    }

    return inside;
  }

  function pointInPolygon(point, polygon) {

    if (!polygon || !polygon.length) {
      return false;
    }

    if (!pointInRing(point, polygon[0])) {
      return false;
    }

    // Exclude polygon holes.

    for (let i = 1; i < polygon.length; i++) {

      if (pointInRing(point, polygon[i])) {
        return false;
      }
    }

    return true;
  }

  function pointInGeometry(point, geometry) {

    if (!geometry) {
      return false;
    }

    if (geometry.type === "Polygon") {
      return pointInPolygon(
        point,
        geometry.coordinates
      );
    }

    if (geometry.type === "MultiPolygon") {

      return geometry.coordinates.some(
        polygon => pointInPolygon(point, polygon)
      );
    }

    return false;
  }

  /* ----------------------------------------------------------
     LOAD EXISTING BBV COVERAGE
     ---------------------------------------------------------- */

  async function loadCoverage(time) {

    const path =
      `data/ae_coverage/ae_bbv_coverage/covered_${time}min.geojson`;

    const response = await fetch(path, {
      cache: "no-cache"
    });

    if (!response.ok) {
      throw new Error(
        `Unable to load ${path}: HTTP ${response.status}`
      );
    }

    const data = await response.json();

    if (
      data.type !== "FeatureCollection" ||
      !Array.isArray(data.features) ||
      data.features.length !== 1
    ) {
      throw new Error(
        `Invalid ${time}-minute coverage GeoJSON`
      );
    }

    const feature = data.features[0];
    const meta = feature.properties || {};

    if (
      Number(meta.threshold_minutes) !== time ||
      meta.coverage_type !== "covered" ||
      Number(meta.hospital_count) !== SITE_COUNT ||
      meta.routing_engine !== "Valhalla"
    ) {
      throw new Error(
        `${time}-minute coverage metadata mismatch`
      );
    }

    if (
      !["Polygon", "MultiPolygon"].includes(
        feature.geometry?.type
      )
    ) {
      throw new Error(
        `Unsupported coverage geometry at ${time} minutes`
      );
    }

    return feature.geometry;
  }

  /* ----------------------------------------------------------
     GET REPRESENTATIVE MSOA POINTS
     ---------------------------------------------------------- */

  function getMsoaPoints() {

    const points = new Map();

    for (const feature of state.geojson.features) {

      const code =
        feature.properties?.msoa21_code;

      if (!code || !feature.geometry) {
        continue;
      }

      const layer = L.geoJSON(feature);
      const bounds = layer.getBounds();

      if (!bounds.isValid()) {
        continue;
      }

      const centre = bounds.getCenter();

      points.set(code, [
        centre.lng,
        centre.lat
      ]);
    }

    return points;
  }

  /* ----------------------------------------------------------
     CALCULATE COVERAGE
     ---------------------------------------------------------- */

  function calculateCoverage(
    rows,
    points,
    geometry
  ) {

    let coveredPopulation = 0;
    let coveredCases = 0;
    let coveredMsoas = 0;
    let assessedPopulation = 0;
    let assessedCases = 0;
    let assessedMsoas = 0;

    for (const row of rows) {

      const point = points.get(row.code);

      if (!point) {
        continue;
      }

      assessedMsoas++;
      assessedPopulation += row.population;
      assessedCases += row.expectedCases;

      if (pointInGeometry(point, geometry)) {

        coveredMsoas++;

        coveredPopulation += row.population;

        coveredCases += row.expectedCases;
      }
    }

    return {
      coveredPopulation,
      coveredCases,
      coveredMsoas,
      assessedPopulation,
      assessedCases,
      assessedMsoas
    };
  }

  /* ----------------------------------------------------------
     NATIONAL COVERAGE TABLE
     ---------------------------------------------------------- */

  function renderCoverageTable(results) {

    const container =
      byId("optout-national-coverage");

    if (!container) {
      return;
    }

    let html = `
      <div class="table-wrapper">
        <table class="simple-table">
          <thead>
            <tr>
              <th>Driving time</th>
              <th>MSOAs covered</th>
              <th>Included population covered</th>
              <th>Population coverage</th>
              <th>Expected CHB cases covered</th>
              <th>HBV burden coverage</th>
            </tr>
          </thead>
          <tbody>
    `;

    for (const time of TIMES) {

      const result = results[time];

      const populationPercent =
        result.assessedPopulation > 0
          ? 100 * result.coveredPopulation /
            result.assessedPopulation
          : 0;

      const burdenPercent =
        result.assessedCases > 0
          ? 100 * result.coveredCases /
            result.assessedCases
          : 0;

      html += `
        <tr>
          <td>${time} minutes</td>

          <td>
            ${number(result.coveredMsoas)}
          </td>

          <td>
            ${number(result.coveredPopulation)}
          </td>

          <td>
            ${percent(populationPercent)}
          </td>

          <td>
            ${number(result.coveredCases)}
          </td>

          <td>
            ${percent(burdenPercent)}
          </td>
        </tr>
      `;
    }

    html += `
          </tbody>
        </table>
      </div>

      <p class="help-text">
        Coverage is approximated using MSOA bounding-box
        centre points. Population refers to included
        non-UK-born residents, not the total population.
        Results are based on modelled driving-time
        catchments, not observed A&E attendance.
      </p>
    `;

    container.innerHTML = html;
  }

  /* ----------------------------------------------------------
     MAIN DASHBOARD
     ---------------------------------------------------------- */

  async function initialiseDashboard() {

    if (
      typeof state === "undefined" ||
      !state.dataLoaded ||
      !state.nationalSummary.length ||
      !state.geojson
    ) {
      return false;
    }

    const container =
      byId("optout-national-coverage");

    if (!container) {
      return true;
    }

    setText("optout-sites", number(SITE_COUNT));

    container.textContent =
      "Calculating national BBV testing coverage...";

    try {

      const points = getMsoaPoints();

      const geometries = await Promise.all(
        TIMES.map(loadCoverage)
      );

      const results = {};

      for (let i = 0; i < TIMES.length; i++) {

        const time = TIMES[i];

        results[time] = calculateCoverage(
          state.nationalSummary,
          points,
          geometries[i]
        );
      }

      const thirty = results[30];
      const sixty = results[60];

      if (
        thirty.assessedMsoas === 0 ||
        sixty.assessedMsoas === 0
      ) {
        throw new Error(
          "No MSOAs could be matched to coverage points."
        );
      }

      const populationCoverage =
        thirty.assessedPopulation > 0
          ? 100 * thirty.coveredPopulation /
            thirty.assessedPopulation
          : 0;

      const burdenCoverage =
        thirty.assessedCases > 0
          ? 100 * thirty.coveredCases /
            thirty.assessedCases
          : 0;

      const uncoveredCases =
        sixty.assessedCases -
        sixty.coveredCases;

      setText(
        "optout-population",
        percent(populationCoverage)
      );

      setText(
        "optout-burden",
        percent(burdenCoverage)
      );

      setText(
        "optout-uncovered",
        number(uncoveredCases)
      );

      renderCoverageTable(results);

      console.log(
        "HepBMap opt-out coverage results:",
        results
      );

      return true;

    } catch (error) {

      console.error(
        "Opt-out dashboard error:",
        error
      );

      container.textContent =
        "Unable to calculate coverage: " +
        error.message;

      return true;
    }
  }

  /* ----------------------------------------------------------
     WAIT FOR MAIN APPLICATION
     ---------------------------------------------------------- */

  document.addEventListener(
    "DOMContentLoaded",
    () => {

      let attempts = 0;

      const timer = setInterval(async () => {

        if (
          typeof state !== "undefined" &&
          state.dataLoaded &&
          state.nationalSummary.length
        ) {

          clearInterval(timer);

          await initialiseDashboard();

          return;
        }

        attempts++;

        if (attempts >= 120) {

          clearInterval(timer);

          console.error(
            "Opt-out dashboard: main data unavailable."
          );
        }

      }, 500);
    }
  );

})();
