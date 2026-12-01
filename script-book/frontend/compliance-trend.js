/* Compliance: "Pass rate over time" card (inline SVG, no libraries; follows the app's light/dark theme).
   Pass rate = checks passed / (passed + failed + unknown). Exempt and not-applicable checks are left out.
   Diamonds mark days on which rules, profiles or exemptions changed, because those move the line as much as real fixes do. */
(() => {
  const { api } = ARCH, { el, btn, plural } = ARCH_CMP;
  const NS = 'http://www.w3.org/2000/svg';
  const T = { days: 30, device: '', cache: null };

  const sv = (tag, attrs = {}, style = {}, text) => {
    const e = document.createElementNS(NS, tag);
    Object.entries(attrs).forEach(([k, v]) => e.setAttribute(k, v));
    Object.assign(e.style, style);
    if (text != null) e.textContent = text;
    return e;
  };
  const day = iso => new Date(iso + 'T00:00:00Z').toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
  const pct = v => (v == null ? '—' : `${v % 1 === 0 ? v : v.toFixed(1)}%`);

  async function fetchTrend() {
    const key = `${T.days}|${T.device}`;
    if (T.cache && T.cache.key === key && Date.now() - T.cache.at < 15000) return T.cache.data;
    const data = await api(`/compliance/trend?days=${T.days}${T.device ? '&device_id=' + encodeURIComponent(T.device) : ''}`);
    T.cache = { key, data, at: Date.now() };
    return data;
  }

  function chart(t) {
    const W = 640, H = 214, L = 42, R = 14, TOP = 16, B = 28, pw = W - L - R, ph = H - TOP - B, n = t.points.length;
    const x = i => L + (n === 1 ? pw / 2 : i * pw / (n - 1)), y = v => TOP + ph * (1 - v / 100);
    const known = t.points.filter(p => p.rate != null);
    const s = t.summary;
    const label = known.length
      ? `Pass rate over the last ${t.days} days. Now ${pct(s.current)}${s.change != null ? `, ${s.change >= 0 ? 'up' : 'down'} ${Math.abs(s.change)} points since the start` : ''}.`
      : 'No pass rate history yet.';
    const svg = sv('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': label, preserveAspectRatio: 'xMidYMid meet' }, { width: '100%', height: 'auto', display: 'block', maxHeight: '260px' });

    [0, 50, 100].forEach(v => {                                     // gridlines and y labels
      svg.append(sv('line', { x1: L, x2: W - R, y1: y(v), y2: y(v) }, { stroke: 'var(--line-soft)', strokeWidth: 1 }));
      svg.append(sv('text', { x: L - 8, y: y(v) + 4, 'text-anchor': 'end' }, { fill: 'var(--ink-3)', fontSize: '11px', fontFamily: 'var(--mono)' }, `${v}%`));
    });
    [0, Math.floor((n - 1) / 2), n - 1].filter((v, i, a) => a.indexOf(v) === i).forEach(i =>   // x labels: start, middle, end
      svg.append(sv('text', { x: x(i), y: H - 8, 'text-anchor': i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle' }, { fill: 'var(--ink-3)', fontSize: '11px' }, day(t.points[i].date))));

    const byDate = new Map(t.changes.map(c => [c.date, []]));         // change markers
    t.changes.forEach(c => byDate.get(c.date).push(c.text));
    byDate.forEach((texts, d) => {
      const i = t.points.findIndex(p => p.date === d); if (i < 0) return;
      svg.append(sv('line', { x1: x(i), x2: x(i), y1: TOP + 6, y2: TOP + ph }, { stroke: 'var(--ink-3)', strokeWidth: 1, strokeDasharray: '3 3', opacity: .55 }));
      const m = sv('rect', { x: x(i) - 4, y: TOP - 2, width: 8, height: 8, transform: `rotate(45 ${x(i)} ${TOP + 2})` }, { fill: 'var(--ink-2)' });
      m.append(sv('title', {}, {}, `${day(d)}\n${texts.join('\n')}`)); svg.append(m);
    });

    let seg = [];                                                     // the line, broken wherever there is no data
    const flush = () => {
      if (seg.length > 1) {
        const d = seg.map(([px, py], k) => `${k ? 'L' : 'M'}${px.toFixed(1)} ${py.toFixed(1)}`).join(' ');
        svg.append(sv('path', { d: `${d} L${seg[seg.length - 1][0].toFixed(1)} ${y(0)} L${seg[0][0].toFixed(1)} ${y(0)} Z` }, { fill: 'var(--accent)', opacity: .09 }));
        svg.append(sv('path', { d }, { fill: 'none', stroke: 'var(--accent)', strokeWidth: 2.2, strokeLinejoin: 'round', strokeLinecap: 'round' }));
      } else if (seg.length === 1) svg.append(sv('circle', { cx: seg[0][0], cy: seg[0][1], r: 3 }, { fill: 'var(--accent)' }));
      seg = [];
    };
    t.points.forEach((p, i) => { if (p.rate == null) flush(); else seg.push([x(i), y(p.rate)]); });
    flush();
    const last = [...t.points].reverse().findIndex(p => p.rate != null);
    if (last >= 0) { const i = n - 1 - last; svg.append(sv('circle', { cx: x(i), cy: y(t.points[i].rate), r: 4.5 }, { fill: 'var(--accent)', stroke: 'var(--panel)', strokeWidth: 2 })); }

    const cw = n === 1 ? pw : pw / (n - 1);                           // hover targets with a tooltip per day
    t.points.forEach((p, i) => {
      const r = sv('rect', { x: x(i) - cw / 2, y: TOP, width: cw, height: ph }, { fill: 'transparent' });
      r.append(sv('title', {}, {}, p.rate == null ? `${day(p.date)}: no data`
        : `${day(p.date)}: ${pct(p.rate)}\n${p.passed} of ${p.checked} checks passing on ${plural(p.devices, 'device', 'devices')}${p.exempt ? `\n${p.exempt} exempt` : ''}`));
      svg.append(r);
    });
    return svg;
  }

  function paint(card, body, t) {
    body.replaceChildren();
    const known = t.points.filter(p => p.rate != null);
    if (!known.length) { body.append(el('div', 'empty', 'No history yet. Results appear here after the first check.')); return; }
    const now = t.points[t.points.length - 1], s = t.summary;
    const head = el('div'); head.style.cssText = 'display:flex;flex-wrap:wrap;align-items:baseline;gap:6px 18px;padding:14px 16px 4px';
    const big = el('span', null, pct(now.rate)); big.style.cssText = 'font-size:30px;font-weight:600;letter-spacing:-.02em';
    const sub = el('span', null, now.rate == null ? 'No checks on the latest day' : `${now.passed} of ${now.checked} checks passing on ${plural(now.devices, 'device', 'devices')}`); sub.style.color = 'var(--ink-2)';
    head.append(big, sub);
    if (s.change != null) {
      const d = el('span', null, s.change === 0 ? `No change in ${t.days} days` : `${s.change > 0 ? '▲' : '▼'} ${Math.abs(s.change)} points in ${t.days} days`); d.style.cssText = 'color:var(--ink-2);font-size:13px'; head.append(d);
    }
    if (now.exempt) { const x = el('span', null, `${plural(now.exempt, 'check is', 'checks are')} exempt and not counted`); x.style.cssText = 'color:var(--ink-3);font-size:13px'; head.append(x); }
    const wrap = el('div'); wrap.style.padding = '0 12px'; wrap.append(chart(t));
    const note = el('div', null, '◆ A rule, profile or exemption changed that day (hover for details). Pass rate is checks passed ÷ checks passed, failed or undecided; exempt and not-applicable checks are left out.');
    note.style.cssText = 'padding:2px 16px 12px;font-size:12px;color:var(--ink-3)';
    body.append(head, wrap, note);

    const det = el('details'); det.style.cssText = 'padding:0 16px 14px'; const sm = el('summary', null, 'Show the numbers'); sm.style.cssText = 'cursor:pointer;font-size:13px;color:var(--ink-2)'; det.append(sm);
    const sc = el('div', 'scroll'); sc.style.maxHeight = '260px'; sc.style.overflow = 'auto';
    const tb = el('table'); tb.innerHTML = '<thead><tr><th>Date</th><th class="num">Passed</th><th class="num">Failed</th><th class="num">Unknown</th><th class="num">Exempt</th><th class="num">Pass rate</th></tr></thead>';
    const tbody = el('tbody');
    [...t.points].reverse().forEach(p => { const tr = el('tr'); [day(p.date), p.passed, p.failed, p.unknown, p.exempt, pct(p.rate)].forEach((v, i) => tr.append(el('td', i ? 'num' : null, String(v)))); tbody.append(tr); });
    tb.append(tbody); sc.append(tb); det.append(sc); body.append(det);

    if (t.changes.length) {
      const d2 = el('details'); d2.style.cssText = 'padding:0 16px 14px'; const s2 = el('summary', null, `${plural(t.changes.length, 'change', 'changes')} in this period`); s2.style.cssText = 'cursor:pointer;font-size:13px;color:var(--ink-2)'; d2.append(s2);
      const ul = el('div'); ul.style.cssText = 'display:grid;gap:4px;padding-top:8px;font-size:13px;color:var(--ink-2)';
      [...t.changes].reverse().forEach(c => ul.append(el('div', null, `${day(c.date)}  ${c.text}`)));
      d2.append(ul); body.append(d2);
    }
  }

  /** Returns the card. `devices` = [{id}] for the scope picker; `redraw` repaints the page after a control changes. */
  function trendCard(devices, redraw) {
    if (T.device && !devices.some(d => d.id === T.device)) T.device = '';
    const card = el('div', 'card'), h = el('h2', null, 'Pass rate over time'), acts = el('span', 'acts');
    const sc = el('select', 'ctl'); sc.setAttribute('aria-label', 'Show pass rate for');
    sc.append(new Option('All devices', '')); devices.forEach(d => sc.append(new Option(d.id, d.id))); sc.value = T.device;
    sc.onchange = () => { T.device = sc.value; redraw(); };
    const seg = el('div', 'seg'); seg.setAttribute('role', 'group'); seg.setAttribute('aria-label', 'Time range');
    [7, 30, 90].forEach(d => { const b = btn(`${d} days`, '', () => { T.days = d; redraw(); }); b.setAttribute('aria-pressed', String(T.days === d)); seg.append(b); });
    acts.append(sc, seg); h.append(acts); card.append(h);
    const body = el('div', null, 'Loading…'); body.style.minHeight = '120px'; card.append(body);
    fetchTrend().then(t => paint(card, body, t))
      .catch(e => { body.replaceChildren(el('div', 'empty', `Could not load the trend: ${e.message}`)); });
    return card;
  }

  ARCH_CMP.trendCard = trendCard;
  ARCH_CMP.invalidateTrend = () => { T.cache = null; };
})();
