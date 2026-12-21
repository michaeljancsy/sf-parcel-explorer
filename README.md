# SF parcel housing explorer

An alternative front end for SF Planning / DBI's public "Housing Data System" Power BI dashboard.
Search an address, block/lot, permit number or Planning project ID, or browse the map, then click a
dot or parcel to see everything the dataset holds for that parcel.

## Run it

It's a static site with no build step and no server code. Browsers can call the city's data service
directly, so any static web server works:

    cd sf-parcel-explorer
    python3 -m http.server 8000
    # then open http://localhost:8000

(Opening index.html straight from Finder may not work because browsers restrict file:// pages.)
It also works as-is on GitHub Pages, Netlify, etc.

## Where the data comes from

- Projects, permits, addresses, inspections, occupancy certificates, completions, BMR reporting,
  pipeline figures, manual data corrections, analyst notes and major multi-phase projects: queried
  live from the dashboard's public Power BI dataset (undocumented `querydata` API, model 762559).
  Map dots are cached in the browser until the city refreshes the data.
- Zoning, height, special use districts, historic status, all Planning (PPTS) records, hazard zones,
  SB 79 and other overlays: SF Planning's Property Information Map open service
  (sfplanninggis.org PlanningData MapServer identify), one call per parcel.
- Optional: every DBI permit on the lot (not just housing ones), the assessor record and DBI
  complaints, from PIM's referrer-locked layers. Browsers can't send the Referer those need, so this
  needs a relay (the Cloudflare Worker in the PIM prototype, `worker.js`). Set its URL in
  `config.js`, or open the site once with `?relay=https://<worker>/arcgis/`. Without a relay this
  section is simply hidden.
- Parcel outlines and the address fallback search: DataSF "Parcels – Active and Retired" (acdm-wktn).
- Basemap: CARTO Positron. Map library: MapLibre GL 4.7.1 (vendored in `vendor/`).

## What a parcel view shows

Header with addresses and geography (neighborhood, district, zoning, height), headline numbers,
a combined timeline, then one card per Planning project and per building permit. Each card groups
the fields (overview, timeline, units, affordability, programs, people), lists inspections,
certificates, completions, address records and data corrections, and keeps every remaining column
under "Other fields" and "Dashboard reporting fields" so nothing is dropped.

Files: `index.html`, `style.css`, `app.js` (map, search, parcel view), `api.js` (Power BI client),
`labels.js` (field labels and grouping), `schema.js` (column list per table).

Caveat: the Power BI endpoint is undocumented and could change without notice.
