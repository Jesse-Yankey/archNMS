/* Compliance tab. Three views:
   - Results: pass rate over time, and every device against the rules of the profiles that apply to it.
   - Profiles & rules: where an administrator states those rules (compliance-ui.js).
   - Exemptions: known, justified exceptions, for audit (compliance-exemptions.js).
   Offline (no API) the built-in demo page is kept. */
(() => {
  const { api } = ARCH, { S, RENDER, toast } = ARCH_APP, $ = id => document.getElementById(id);
  const { el, btn, fmt, plural, sevTag, pill, copy, RULE_STATUS } = ARCH_CMP;
  const demoRender = RENDER.compliance;

  // ---- state kept across redraws
  let tab = 'results', sel = null, statusFilter = 'all', roleFilter = '', lastLoad = 0, loading = false;
  let ex = null;                                   // exemption form being filled in: { key, reason, expires, err, focus, caret }
  const SEV = { high: 3, medium: 2, low: 1 };
  const DEV_STATUS = { compliant: ['up', 'Compliant'], noncompliant: ['down', 'Needs attention'], norules: ['', 'No rules apply'], nodata: ['', 'No backup yet'] };
  const todayUTC = () => new Date().toISOString().slice(0, 10);
  const dateOnly = iso => iso ? new Date(iso).toLocaleDateString(undefined, { dateStyle: 'medium' }) : '—';

  // ---- data
  const load = async () => {
    if (loading) return; loading = true;
    try { S.compliance = await api('/compliance'); lastLoad = Date.now(); }
    catch (e) { S.compliance = null; console.warn('Compliance API unavailable:', e.message); }
    finally { loading = false; }
  };
  ARCH.loaders.push(async () => { await load(); });          // never throws, so other tabs keep their online state

  const refresh = async okMsg => { ARCH_CMP.invalidateTrend(); await load(); if (okMsg) toast(okMsg); };
  const act = async (fn, okMsg) => {
    try { await fn(); await refresh(okMsg); }
    catch (e) { toast(`Compliance: ${e.message}`); }
    RENDER.compliance();
  };

  // ---- Results view
  function summary(data) {
    const devs = data.devices, b = el('div', 'banner');
    if (!data.profile_count) {
      b.append(el('span', null, 'No compliance profiles exist yet, so no device is being checked. '), btn('Create a profile', 'ghost sm', () => { tab = 'profiles'; RENDER.compliance(); }));
      return b;
    }
    const bad = devs.filter(d => d.status === 'noncompliant'), high = bad.filter(d => d.worst === 'high');
    const none = devs.filter(d => d.status === 'nodata'), norules = devs.filter(d => d.status === 'norules');
    let soon = 0, expired = 0; const today = Date.parse(todayUTC());
    devs.forEach(d => d.results.forEach(r => {
      const e = r.exemption; if (!e) return;
      if (!e.active && r.status === 'fail') expired++;
      else if (e.active && r.status === 'exempt' && e.expires_at && (Date.parse(e.expires_at) - today) / 864e5 <= 7) soon++;
    }));
    const parts = [];
    if (bad.length) parts.push(`${plural(bad.length, 'device fails', 'devices fail')} at least one rule${high.length ? `, ${high.length} of them a high-severity rule` : ''}.`);
    if (expired) parts.push(`${plural(expired, 'exemption has', 'exemptions have')} expired, so ${expired === 1 ? 'its rule is' : 'their rules are'} enforced again.`);
    if (soon) parts.push(`${plural(soon, 'exemption ends', 'exemptions end')} within 7 days.`);
    if (norules.length) parts.push(`${plural(norules.length, 'device has', 'devices have')} no rules applying: ${norules.map(d => d.id).join(', ')}.`);
    if (none.length) parts.push(`${plural(none.length, 'device has', 'devices have')} no configuration to check yet: ${none.map(d => d.id).join(', ')}.`);
    if (!parts.length) { b.style.display = 'none'; return b; }
    b.append(el('span', null, parts.join(' ')));
    return b;
  }

  function fleetCard(devs, all) {
    const card = el('div', 'card scroll'), h = el('h2', null, 'Devices');
    h.append(el('span', 'count', `${devs.length} of ${all.length}`)); card.append(h);
    if (!devs.length) { card.append(el('div', 'empty', 'No devices match these filters.')); return card; }
    const t = el('table');
    t.innerHTML = '<thead><tr><th>Device</th><th>Status</th><th>Profiles</th><th class="num">Passed</th><th class="num">Failed</th><th class="num">Exempt</th><th>Worst severity</th><th>Config taken</th><th>Checked</th></tr></thead>';
    const tb = el('tbody');
    devs.forEach(d => {
      const tr = el('tr', 'clickable' + (d.id === sel ? ' sel' : '')); tr.tabIndex = 0;
      tr.onclick = () => { sel = d.id; RENDER.compliance(); };
      tr.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); tr.onclick(); } };
      const name = el('td'); name.append(el('span', 'name', d.id));
      const st = el('td'); st.append(pill(DEV_STATUS, d.status));
      const checked = d.passed + d.failed + d.unknown, worst = el('td');
      if (d.worst) worst.append(sevTag(d.worst)); else worst.textContent = '—';
      const has = d.status === 'compliant' || d.status === 'noncompliant';
      const profs = el('td', null, d.profiles.join(', ') || '—'); profs.style.cssText = 'min-width:110px;overflow-wrap:normal;word-break:normal';   // keep names whole
      tr.append(name, st, profs,
        el('td', 'num', has ? `${d.passed} / ${checked}` : '—'), el('td', 'num', has ? String(d.failed) : '—'), el('td', 'num', has && d.exempt ? String(d.exempt) : '—'),
        worst, el('td', 'cmp-nw', fmt(d.config_taken_at)), el('td', 'cmp-nw', fmt(d.evaluated_at)));
      tb.append(tr);
    });
    t.append(tb); card.append(t); return card;
  }

  function failingRulesCard(devs) {
    const by = new Map();
    devs.forEach(d => d.results.filter(r => r.status === 'fail').forEach(r => {
      const k = r.rule_id; if (!by.has(k)) by.set(k, { r, devs: [] }); by.get(k).devs.push(d.id);
    }));
    if (!by.size) return null;
    const rows = [...by.values()].sort((a, b) => SEV[b.r.severity] - SEV[a.r.severity] || b.devs.length - a.devs.length);
    const card = el('div', 'card scroll'), h = el('h2', null, 'Failing rules across devices');
    h.append(el('span', 'count', plural(rows.length, 'rule', 'rules'))); card.append(h);
    const t = el('table');
    t.innerHTML = '<thead><tr><th>Rule</th><th>Profile</th><th>Severity</th><th class="num">Devices</th><th>Affected</th></tr></thead>';
    const tb = el('tbody');
    rows.forEach(({ r, devs: ids }) => {
      const tr = el('tr'), sv = el('td'), who = el('td', 'wrap');
      sv.append(sevTag(r.severity)); who.append(el('span', 'cmp-who', ids.join(', ')));
      tr.append(el('td', null, r.title), el('td', null, r.profile), sv, el('td', 'num', String(ids.length)), who); tb.append(tr);
    });
    t.append(tb); card.append(t); return card;
  }

  // ---- exemptions on a rule
  function openExemptForm(r, d) {
    const e = r.exemption;
    ex = { key: `${d.id}|${r.rule_id}`, reason: e ? e.reason : '', expires: e && e.expires_at && e.expires_at >= todayUTC() ? e.expires_at : '', err: '', focus: 'reason', caret: e ? e.reason.length : 0 };
    RENDER.compliance();
  }

  function exemptForm(r, d) {
    const f = el('div', 'cmp-exform'), a = el('label', null, 'Why is this device excused from this rule? (required)'), b = el('label', null, 'Ends on (optional)');
    const ta = el('textarea', 'ctl'); ta.value = ex.reason; ta.maxLength = 500; ta.rows = 3; ta.setAttribute('aria-required', 'true');
    ta.oninput = () => { ex.reason = ta.value; ex.focus = 'reason'; ex.caret = ta.selectionStart; };
    ta.onkeyup = () => { ex.caret = ta.selectionStart; };
    a.append(ta);
    const dt = el('input', 'ctl'); dt.type = 'date'; dt.min = todayUTC(); dt.value = ex.expires; dt.onchange = () => { ex.expires = dt.value; };
    dt.onfocus = () => { ex.focus = null; };
    b.append(dt, el('span', 'hint', 'Leave empty for no end date. The exemption stops at the end of that day (UTC) and the rule is enforced again.'));
    f.append(a, b);
    if (ex.err) f.append(el('div', 'cmp-err', ex.err));
    const row = el('div'); row.style.cssText = 'display:flex;gap:10px';
    row.append(btn('Save exemption', 'primary', async () => {
      ex.err = '';
      try {
        await api('/compliance/exemptions', { method: 'POST', body: JSON.stringify({ rule_id: r.rule_id, device_id: d.id, reason: ex.reason, expires_at: ex.expires || null }) });
        ex = null; await refresh('Exemption saved.');
      } catch (e) { ex.err = e.message; }
      RENDER.compliance();
    }), btn('Cancel', 'ghost', () => { ex = null; RENDER.compliance(); }));
    f.append(row);
    if (ex.focus === 'reason') setTimeout(() => { if (ta.isConnected) { ta.focus(); try { ta.setSelectionRange(ex.caret, ex.caret); } catch (_) {} } }, 0);
    return f;
  }

  const removeExemption = async (e, d, r) => {
    if (!confirm(`Remove the exemption of ${d.id} from “${r.title}”? The rule will be enforced on this device again.`)) return;
    try { await api(`/compliance/exemptions/${e.id}`, { method: 'DELETE' }); await refresh('Exemption removed.'); }
    catch (err) { toast(err.message); }
    RENDER.compliance();
  };

  function ruleRow(r, d) {
    const formOpen = !!ex && ex.key === `${d.id}|${r.rule_id}`, e = r.exemption;
    const det = el('details', 'cmp-rule'); if (r.status === 'fail' || formOpen) det.open = true;
    const s = el('summary'), shortReason = e && e.reason.length > 90 ? e.reason.slice(0, 88) + '…' : e && e.reason;
    s.append(pill(RULE_STATUS, r.status), el('span', 'cmp-title', r.title), sevTag(r.severity), el('span', 'cmp-prof', r.profile),
      el('span', 'cmp-detail', r.status === 'exempt' ? `Exempt: ${shortReason}` : r.detail));
    det.append(s);
    const body = el('div', 'cmp-body');
    if (r.message) body.append(el('div', null, r.message));
    if (r.evidence.length) { const w = el('div'); w.append(el('h4', null, r.status === 'pass' ? 'Matched in the configuration' : 'Found in the configuration'), el('pre', 'cmp-pre', r.evidence.join('\n'))); body.append(w); }

    if (r.status === 'exempt' && e) {
      const box = el('div', 'cmp-exbox');
      box.append(el('h4', null, 'Exempt'), el('div', null, e.reason),
        el('div', 'cmp-exmeta', `Granted by ${e.by || 'unknown'} on ${dateOnly(e.at)} · ${e.expires_at ? 'ends ' + dateOnly(e.expires_at) : 'no end date'} · without it this rule would be: ${r.underlying === 'unknown' ? 'Unknown' : 'Fail'}`));
      const row = el('div'); row.style.cssText = 'display:flex;gap:8px;margin-top:8px';
      row.append(btn('Change…', 'ghost sm', () => openExemptForm(r, d)), btn('Remove exemption', 'ghost sm', () => removeExemption(e, d, r)));
      box.append(row); body.append(box);
    } else {
      if (e && !e.active) body.append(el('div', 'cmp-exmeta', `A previous exemption ended on ${dateOnly(e.expires_at)} (reason given: ${e.reason}).`));
      if (e && e.active && r.status === 'pass') {
        const n = el('div', 'cmp-exmeta', 'An exemption exists for this rule, but the rule now passes, so it is no longer needed. '); n.append(btn('Remove it', 'ghost sm', () => removeExemption(e, d, r)));
        body.append(n);
      }
      if (r.status === 'fail' && r.fix) {
        const w = el('div'), row = el('div', 'cmp-fix');
        w.append(el('h4', null, 'Suggested fix'));
        row.append(el('pre', 'cmp-pre', r.fix), btn('Copy', 'ghost sm', () => copy(r.fix, 'Fix copied.')));
        w.append(row); body.append(w);
      }
      if ((r.status === 'fail' || r.status === 'unknown') && !formOpen) {
        const row = el('div'); row.append(btn(e && !e.active ? 'Renew exemption…' : 'Exempt this device…', 'ghost sm', () => openExemptForm(r, d))); body.append(row);
      }
    }
    if (formOpen) body.append(exemptForm(r, d));
    if (!body.children.length) body.append(el('div', null, 'Nothing more to show for this rule.'));
    det.append(body); return det;
  }

  function detailCard(d) {
    const card = el('div', 'card'), h = el('h2');
    h.append(el('span', 'mono', d.id), pill(DEV_STATUS, d.status));
    const acts = el('span', 'acts');
    const fails = d.results.filter(r => r.status === 'fail' && r.fix);
    if (fails.length) acts.append(btn('Copy all fixes', 'ghost', () => copy(fails.map(r => `! ${r.title}\n${r.fix}`).join('\n\n'), 'Fixes copied.')));
    h.append(acts); card.append(h);
    const ml = el('div', 'meta-line'), mi = (l, tx) => { const s = el('span', null, l + ' '); s.append(el('b', null, tx)); return s; };
    ml.append(mi('Address', d.ip), mi('Role', d.role || '—'), mi('Config taken', fmt(d.config_taken_at)), mi('Checked', fmt(d.evaluated_at)));
    if (d.family) ml.append(mi('Syntax', d.family === 'vrp' ? 'Huawei VRP' : 'Cisco IOS-style'));
    if (d.profiles.length) ml.append(mi('Profiles', d.profiles.join(', ')));
    card.append(ml);
    if (d.backup_error) { const w = el('div', 'banner'); w.append(el('span', null, `The latest backup attempt failed (${d.backup_error}). These results are from the last configuration that was stored.`)); card.append(w); }
    if (d.status === 'nodata') { card.append(el('div', 'empty', 'There is no stored configuration for this device, so nothing can be checked. Run a backup from the Configurations tab.')); return card; }
    if (d.status === 'norules') {
      const e = el('div', 'empty');
      e.append(el('div', null, `No enabled rule applies to this device. Add its role${d.role ? ` (“${d.role}”)` : ''} or the device itself to a profile that has rules.`),
        btn('Open Profiles & rules', 'ghost', () => { tab = 'profiles'; RENDER.compliance(); }));
      card.append(e); return card;
    }
    const order = { fail: 0, unknown: 1, exempt: 2, pass: 3, na: 4 };
    [...d.results].sort((a, b) => order[a.status] - order[b.status] || SEV[b.severity] - SEV[a.severity]).forEach(r => card.append(ruleRow(r, d)));
    return card;
  }

  function resultsView(data) {
    const all = data.devices;
    if (!sel || !all.some(d => d.id === sel)) sel = (all.find(d => d.status === 'noncompliant') || all[0] || {}).id;
    const roles = [...new Set(all.map(d => d.role).filter(Boolean))].sort();
    const shown = all.filter(d => (statusFilter === 'all' || d.status === statusFilter) && (!roleFilter || d.role === roleFilter));

    const tb = el('div', 'toolbar'), seg = el('div', 'seg');
    seg.setAttribute('role', 'group'); seg.setAttribute('aria-label', 'Status filter');
    [['all', 'All'], ['noncompliant', 'Needs attention'], ['compliant', 'Compliant'], ['norules', 'No rules apply'], ['nodata', 'No backup']].forEach(([k, l]) => {
      const b = btn(l, '', () => { statusFilter = k; RENDER.compliance(); }); b.setAttribute('aria-pressed', String(statusFilter === k)); seg.append(b);
    });
    tb.append(seg);
    if (roles.length > 1) {
      const rs = el('select', 'ctl'); rs.setAttribute('aria-label', 'Role');
      rs.append(new Option('All roles', '')); roles.forEach(r => rs.append(new Option(r, r))); rs.value = roleFilter;
      rs.onchange = () => { roleFilter = rs.value; RENDER.compliance(); }; tb.append(rs);
    }
    const right = el('span', 'grow'); right.style.cssText = 'display:flex;gap:8px;align-items:center';
    right.append(btn('Export CSV', 'ghost', () => { window.location.href = '/api/compliance/export.csv'; }),
      btn('Check now', 'primary', () => act(() => api('/compliance/run', { method: 'POST' }), 'All devices re-checked.')));
    tb.append(right);

    const spaced = c => { if (c) c.style.marginTop = '18px'; return c; };
    const parts = [tb, summary(data)];
    if (data.profile_count) parts.push(spaced(ARCH_CMP.trendCard(all, () => RENDER.compliance())));
    parts.push(spaced(fleetCard(shown, all)), spaced(failingRulesCard(all)));
    const d = all.find(x => x.id === sel); if (d) parts.push(spaced(detailCard(d)));
    return parts.filter(Boolean);
  }

  // ---- the Compliance page: a tab bar over one of the views
  RENDER.compliance = () => {
    const data = S.compliance;
    if (!ARCH.online || !data) return demoRender();
    const v = $('view-compliance'), bar = el('div', 'toolbar'), seg = el('div', 'seg');
    seg.setAttribute('role', 'group'); seg.setAttribute('aria-label', 'Compliance view');
    [['results', 'Results'], ['profiles', 'Profiles & rules'], ['exemptions', 'Exemptions']].forEach(([k, l]) => {
      const b = btn(l, '', () => { if (tab !== k) { tab = k; RENDER.compliance(); } }); b.setAttribute('aria-pressed', String(tab === k)); seg.append(b);
    });
    bar.append(seg);
    bar.style.marginBottom = '14px';

    if (tab === 'profiles') {
      if (ARCH_CMP.isEditing() && v.querySelector('.cmp-form')) return;   // never rebuild a form someone is typing in
      const body = el('div');
      v.replaceChildren(bar, body);
      ARCH_CMP.renderProfiles(body, () => { ARCH_CMP.invalidateTrend(); load(); });   // results reload quietly in the background after any change
      return;
    }
    if (tab === 'exemptions') {
      const body = el('div');
      v.replaceChildren(bar, body);
      ARCH_CMP.renderExemptions(body, () => { ARCH_CMP.invalidateTrend(); load(); }, id => { sel = id; tab = 'results'; RENDER.compliance(); });
      return;
    }
    if (Date.now() - lastLoad > 20000 && !loading) load().then(() => { if (ARCH_APP.active === 'compliance' && tab === 'results') RENDER.compliance(); });
    v.replaceChildren(bar, ...resultsView(data));
  };
})();
