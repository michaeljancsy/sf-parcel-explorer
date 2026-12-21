// Minimal client for the public Power BI "querydata" endpoint behind
// SF Planning/DBI's Housing Data System dashboard. Undocumented API: it can change.
(function () {
  const BASE = "https://wabi-us-gov-iowa-api.analysis.usgovcloudapi.net/public/reports";
  const KEY = "5ec75102-c08f-467d-baae-f248df463ebe";
  const MODEL_ID = 762559;
  const PAGE = 30000; // server caps a window at 30k rows

  const lit = (v) => ({ Literal: { Value: "'" + String(v).replace(/'/g, "''") + "'" } });
  const col = (p) => ({ Column: { Expression: { SourceRef: { Source: "t" } }, Property: p } });

  // Filter helpers. Each returns one Where entry; pass an array of them (AND).
  const F = {
    in: (c, vals) => ({ Condition: { In: { Expressions: [col(c)], Values: vals.map((v) => [lit(v)]) } } }),
    contains: (c, v) => ({ Condition: { Contains: { Left: col(c), Right: lit(v) } } }),
    startsWith: (c, v) => ({ Condition: { StartsWith: { Left: col(c), Right: lit(v) } } }),
  };

  function body(table, cols, where, top, restart) {
    const q = {
      Version: 2,
      From: [{ Name: "t", Entity: table, Type: 0 }],
      Select: cols.map((c) => ({ Column: { Expression: { SourceRef: { Source: "t" } }, Property: c }, Name: c })),
    };
    if (where && where.length) q.Where = where;
    const win = { Count: top };
    if (restart) win.RestartTokens = restart;
    return {
      version: "1.0.0",
      queries: [{ Query: { Commands: [{ SemanticQueryDataShapeCommand: {
        Query: q,
        Binding: { Primary: { Groupings: [{ Projections: cols.map((_, i) => i) }] },
          DataReduction: { DataVolume: 3, Primary: { Window: win } }, Version: 1 },
      } }] } }],
      modelId: MODEL_ID,
    };
  }

  // Decode Power BI's compressed DSR row format into plain objects.
  function decode(resp, cols) {
    const res = resp.results && resp.results[0] && resp.results[0].result;
    if (!res || !res.data) throw new Error("Unexpected response from data service");
    const dsr = res.data.dsr;
    if (dsr.DataShapes && dsr.DataShapes[0] && dsr.DataShapes[0]["odata.error"]) {
      throw new Error("Query error: " + JSON.stringify(dsr.DataShapes[0]["odata.error"]).slice(0, 300));
    }
    if (!dsr.DS) throw new Error("Query error (no data set returned)");
    const ds = dsr.DS[0];
    const vd = ds.ValueDicts || {};
    const ph = ds.PH[0];
    const dmKey = Object.keys(ph).find((k) => k.startsWith("DM"));
    const dm = ph[dmKey] || [];
    let schema = null, prev = new Array(cols.length).fill(null);
    const rows = [];
    for (const r of dm) {
      if (r.S) schema = r.S;
      // Single-column results use G0 instead of C; a missing G0 means null.
      const single = !r.C && cols.length === 1;
      const c = r.C || ("G0" in r ? [r.G0] : []);
      const rep = r.R || 0, nul = r["Ø"] || 0;
      let ci = 0;
      const row = new Array(cols.length);
      for (let i = 0; i < cols.length; i++) {
        let v;
        if ((rep >> i) & 1) v = prev[i];
        else if ((nul >> i) & 1 || (single && !("G0" in r))) v = null;
        else {
          v = c[ci++];
          const dn = schema && schema[i] && schema[i].DN;
          if (dn && typeof v === "number") v = vd[dn][v];
        }
        row[i] = v;
      }
      prev = row;
      rows.push(row);
    }
    return { rows, restart: ds.RT || null };
  }

  async function post(b) {
    const r = await fetch(BASE + "/querydata?synchronous=true", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-PowerBI-ResourceKey": KEY },
      body: JSON.stringify(b),
    });
    if (!r.ok) throw new Error("Data service returned HTTP " + r.status);
    return r.json();
  }

  // Query a table, following restart tokens until all rows are in.
  // Returns array of objects. opts.limit stops early; opts.onPage(n) reports progress.
  async function query(table, cols, where, opts = {}) {
    if (!cols) cols = window.SCHEMA[table].map((f) => f[0]);
    for (const w of where || []) {
      const c = w.Condition && w.Condition.In;
      if (c && c.Values.length === 0) return []; // empty IN list: nothing to fetch
    }
    const limit = opts.limit || Infinity;
    let out = [], restart = null;
    for (;;) {
      const top = Math.min(PAGE, limit - out.length);
      const { rows, restart: rt } = decode(await post(body(table, cols, where, top, restart)), cols);
      for (const r of rows) {
        const o = {};
        cols.forEach((c, i) => (o[c] = r[i]));
        out.push(o);
      }
      if (opts.onPage) opts.onPage(out.length);
      if (!rt || rows.length < top || out.length >= limit) return out;
      restart = rt;
    }
  }

  // Split long IN lists into chunks to keep requests small.
  async function queryIn(table, colName, values, cols, extraWhere = []) {
    const vals = [...new Set(values.filter((v) => v != null && v !== ""))];
    const chunks = [];
    for (let i = 0; i < vals.length; i += 200) chunks.push(vals.slice(i, i + 200));
    const parts = await Promise.all(chunks.map((ch) => query(table, cols, [F.in(colName, ch), ...extraWhere])));
    return parts.flat();
  }

  window.PBI = { query, queryIn, F };
})();
