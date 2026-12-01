/* Compliance: shared helpers and the "Profiles & rules" admin view.
   An admin creates profiles (which devices they apply to) and states the rules inside each one.
   Loaded before api-compliance.js, which draws the Results view and the tab bar. */
window.ARCH_CMP = (() => {
  const { api } = ARCH, { toast } = ARCH_APP;

  // ---- tiny DOM helpers. Config lines and rule text are untrusted: only ever use textContent.
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const btn = (label, cls, fn) => { const b = el('button', cls, label); b.type = 'button'; b.onclick = fn; return b; };
  const fmt = iso => iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '—';
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const SEV_LABEL = { high: 'High', medium: 'Medium', low: 'Low' };
  const FAM_LABEL = { any: 'Any syntax', ios: 'Cisco IOS-style', vrp: 'Huawei VRP' };
  const MODE_TEXT = { exact: 'is exactly', starts_with: 'starts with', contains: 'contains', regex: 'matches the pattern' };
  const RULE_STATUS = { pass: ['up', 'Pass'], fail: ['down', 'Fail'], unknown: ['warn', 'Unknown'], exempt: ['', 'Exempt'], na: ['', 'Not applicable'] };
  const sevTag = s => el('span', 'cmp-sev ' + s, SEV_LABEL[s]);
  const pill = (map, key) => el('span', 'pill ' + map[key][0], map[key][1]);
  const copy = (text, msg) => { navigator.clipboard && navigator.clipboard.writeText(text).catch(() => {}); toast(msg); };
  const sentence = r => `${r.section ? `In every “${r.section}” section, the` : 'At the top level, the'} configuration ${r.kind === 'must_contain' ? 'must contain' : 'must not contain'} a line that ${MODE_TEXT[r.mode] || '…'} “${r.pattern || '…'}”.`;
  const scopeText = p => p.all_devices ? 'All devices' : [p.roles.length ? 'Roles: ' + p.roles.join(', ') : '', p.devices.length ? plural(p.devices.length, 'named device', 'named devices') : ''].filter(Boolean).join(' · ');

  document.head.append(el('style', null, `
    .cmp-sev{font:500 11.5px var(--mono);padding:1px 7px;border-radius:99px;border:1px solid var(--line);color:var(--ink-2);white-space:nowrap}
    .cmp-sev.high{color:var(--down);border-color:var(--down)} .cmp-sev.medium{color:var(--warn);border-color:var(--warn)}
    .cmp-rule{border-bottom:1px solid var(--line-soft)} .cmp-rule:last-child{border-bottom:0}
    .cmp-rule > summary{display:flex;align-items:center;gap:12px;padding:10px 16px;cursor:pointer;list-style:none}
    .cmp-rule > summary::-webkit-details-marker{display:none}
    .cmp-rule > summary::before{content:"▸";color:var(--ink-3);font-size:11px;width:10px}
    .cmp-rule[open] > summary::before{content:"▾"}
    .cmp-rule > summary:hover{background:var(--panel-2)}
    .cmp-rule > summary:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}
    .cmp-title{font-weight:500;min-width:0} .cmp-prof{color:var(--ink-3);font-size:12px}
    .cmp-detail{color:var(--ink-3);font-size:12.5px;margin-left:auto;text-align:right;max-width:44%}
    .cmp-body{padding:2px 16px 14px 38px;display:grid;gap:10px;font-size:13px;color:var(--ink-2)}
    .cmp-body h4{margin:0 0 4px;font-size:12px;font-weight:500;color:var(--ink-3)}
    .cmp-pre{margin:0;padding:9px 11px;background:var(--panel-2);border:1px solid var(--line-soft);border-radius:7px;font:12.5px/1.5 var(--mono);color:var(--ink);white-space:pre-wrap;overflow-wrap:anywhere}
    .cmp-fix{display:flex;gap:8px;align-items:flex-start} .cmp-fix .cmp-pre{flex:1}
    .cmp-nw{white-space:nowrap}
    .cmp-exbox{padding:10px 12px;border-left:3px solid var(--warn);background:var(--panel-2);border-radius:0 7px 7px 0;display:grid;gap:4px;color:var(--ink)}
    .cmp-exmeta{font-size:12.5px;color:var(--ink-3)}
    .cmp-exform{display:grid;gap:10px;max-width:640px} .cmp-exform label{display:grid;gap:5px;font-size:13px;color:var(--ink-2)}
    .cmp-exform textarea{resize:vertical;font:inherit} .cmp-exform .hint{font-size:12px;color:var(--ink-3)}
    .cmp-who{font:12.5px var(--mono);color:var(--ink-2);overflow-wrap:anywhere}
    .cmp-form{display:grid;grid-template-columns:repeat(auto-fit,minmax(250px,1fr));gap:14px 22px;padding:16px}
    .cmp-form label,.cmp-field{display:grid;align-content:start;gap:5px;font-size:13px;color:var(--ink-2)}
    .cmp-form .wide{grid-column:1/-1} .cmp-form .hint{font-size:12px;color:var(--ink-3)}
    .cmp-form textarea{min-height:64px;resize:vertical;font:inherit}
    .cmp-form fieldset{border:1px solid var(--line-soft);border-radius:8px;padding:10px 14px;margin:0;display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:6px 20px}
    .cmp-form legend{font-size:12.5px;color:var(--ink-3);padding:0 6px}
    .cmp-chk{display:flex;gap:8px;align-items:center;font-size:13px;color:var(--ink)} .cmp-chk small{color:var(--ink-3)}
    .cmp-sentence{padding:9px 12px;border-left:3px solid var(--accent);background:var(--panel-2);border-radius:0 7px 7px 0;color:var(--ink);font-size:13.5px}
    .cmp-err{padding:9px 12px;border-left:3px solid var(--down);background:var(--panel-2);border-radius:0 7px 7px 0;color:var(--ink);font-size:13px}
    .cmp-test{display:flex;flex-wrap:wrap;gap:8px;align-items:center} .cmp-test-out{display:grid;gap:6px}
    .cmp-row-acts{display:flex;gap:6px;justify-content:flex-end}
    .cmp-tpl{padding:8px 16px;border-bottom:1px solid var(--line-soft);display:grid;gap:2px} .cmp-tpl:last-child{border-bottom:0}
    .cmp-tpl .s{color:var(--ink-3);font-size:12.5px;margin-left:26px}
    .cmp-group{padding:8px 16px;font-size:12px;font-weight:600;color:var(--ink-3);background:var(--panel-2);letter-spacing:.02em}
    .cmp-intro{padding:18px 16px;color:var(--ink-2);font-size:13.5px;display:grid;gap:10px;max-width:70ch}
    @media (max-width:720px){.cmp-rule > summary{flex-wrap:wrap}.cmp-detail{max-width:none;margin-left:22px;text-align:left}}
  `));

  // ---------------------------------------------------------------------------------------
  // Profiles & rules view
  // ---------------------------------------------------------------------------------------
  const P = { data: null, view: 'list', profileForm: null, rule: null, picking: false, templates: null, tplSel: new Set(), formErr: '', test: null, testDevice: '' };
  let root = null, onChange = () => {};

  const loadProfiles = async () => { P.data = await api('/compliance/profiles'); };
  const call = async (fn, okMsg) => {                                // run a change; keep the form open and show the message if it fails
    try { const r = await fn(); await loadProfiles(); onChange(); if (okMsg) toast(okMsg); return r; }
    catch (e) { P.formErr = e.message; return null; }
    finally { draw(); }
  };
  const blankProfile = () => ({ id: null, name: '', description: '', all_devices: false, roles: [], devices: [], enabled: true, starter: false });
  const blankRule = () => ({ id: null, title: '', severity: 'medium', family: 'any', kind: 'must_contain', section: '', mode: 'exact', pattern: '', message: '', fix: '', enabled: true });

  function field(label, input, hint, cls) {
    const l = el('label', cls || null, label); l.append(input); if (hint) l.append(el('span', 'hint', hint)); return l;
  }
  const textInput = (draft, key, placeholder) => { const i = el('input', 'ctl'); i.type = 'text'; i.value = draft[key] || ''; if (placeholder) i.placeholder = placeholder; i.oninput = () => { draft[key] = i.value; }; return i; };
  const selectInput = (draft, key, opts, after) => {
    const s = el('select', 'ctl'); opts.forEach(([v, t]) => s.append(new Option(t, v))); s.value = draft[key];
    s.onchange = () => { draft[key] = s.value; after && after(); }; return s;
  };
  const checkbox = (label, checked, fn, note) => {
    const l = el('label', 'cmp-chk'), c = el('input'); c.type = 'checkbox'; c.checked = checked; c.onchange = () => fn(c.checked);
    l.append(c, el('span', null, label)); if (note) l.append(el('small', null, note)); return [l, c];
  };
  const errBox = () => P.formErr ? el('div', 'cmp-err', P.formErr) : null;

  // ---- list of profiles
  function listView() {
    const parts = [], tb = el('div', 'toolbar');
    tb.append(el('span', 'note', 'A profile is a named set of rules for a group of devices, for example “Access switches” or “Firewalls”.'),
      Object.assign(btn('New profile', 'primary', () => { P.profileForm = blankProfile(); P.formErr = ''; draw(); }), { style: 'margin-left:auto' }));
    parts.push(tb);
    if (P.profileForm) parts.push(profileForm());
    const card = el('div', 'card scroll'), h = el('h2', null, 'Profiles'); h.append(el('span', 'count', String(P.data.profiles.length))); card.append(h);
    if (!P.data.profiles.length) {
      const i = el('div', 'cmp-intro');
      i.append(el('div', null, 'No profiles yet, so no device is being checked.'),
        el('div', null, 'Create a profile, choose which roles or devices it covers, then state the rules those devices must follow. Different profiles can have completely different rules, for example one for switches and another for routers or firewalls.'));
      card.append(i);
    } else {
      const t = el('table');
      t.innerHTML = '<thead><tr><th>Profile</th><th>Applies to</th><th class="num">Devices</th><th class="num">Rules</th><th>Status</th><th>Last changed</th></tr></thead>';
      const tb2 = el('tbody');
      P.data.profiles.forEach(p => {
        const tr = el('tr', 'clickable'); tr.tabIndex = 0;
        tr.onclick = () => { P.view = p.id; P.profileForm = P.rule = null; P.picking = false; P.formErr = ''; draw(); };
        tr.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); tr.onclick(); } };
        const n = el('td'); n.append(el('span', 'name', p.name));
        const st = el('td'); st.append(el('span', 'pill ' + (p.enabled ? 'up' : ''), p.enabled ? 'On' : 'Off'));
        tr.append(n, el('td', null, scopeText(p)), el('td', 'num', String(p.device_ids.length)), el('td', 'num', String(p.rules.length)), st, el('td', null, fmt(p.updated_at)));
        tb2.append(tr);
      });
      t.append(tb2); card.append(t);
    }
    parts.push(card);
    return parts;
  }

  // ---- create / edit a profile
  function profileForm() {
    const d = P.profileForm, card = el('div', 'card'), form = el('div', 'cmp-form');
    card.append(el('h2', null, d.id ? 'Edit profile' : 'New profile'));
    form.append(field('Profile name', textInput(d, 'name', 'e.g. Access switches')), field('Description (optional)', textInput(d, 'description', 'What this profile is for')));

    const fs = el('fieldset', 'wide'); fs.append(el('legend', null, 'Applies to'));
    const roleBoxes = [], devBoxes = [];
    const [allL] = checkbox('All devices', d.all_devices, v => { d.all_devices = v; draw(); }); allL.style.gridColumn = '1/-1'; fs.append(allL);
    const roles = [...new Set([...P.data.roles, ...d.roles])].sort();
    roles.forEach(r => {
      const count = P.data.devices.filter(x => x.role === r).length;
      const [l, c] = checkbox(r, d.roles.includes(r), v => { d.roles = v ? [...d.roles, r] : d.roles.filter(x => x !== r); }, plural(count, 'device', 'devices'));
      c.disabled = d.all_devices; fs.append(l);
    });
    if (!roles.length) fs.append(el('span', 'hint', 'No device roles exist yet. Set a role on each device, or choose devices by name below.'));
    form.append(fs);

    const det = el('details', 'wide'), sum = el('summary', null, `Also apply to specific devices${d.devices.length ? ` (${d.devices.length} chosen)` : ''}`);
    sum.style.cursor = 'pointer'; det.open = d.devices.length > 0; det.append(sum);
    const grid = el('div', 'cmp-form'); grid.style.padding = '10px 0 0';
    P.data.devices.forEach(x => {
      const [l, c] = checkbox(x.id, d.devices.includes(x.id), v => { d.devices = v ? [...d.devices, x.id] : d.devices.filter(y => y !== x.id); sum.textContent = `Also apply to specific devices${d.devices.length ? ` (${d.devices.length} chosen)` : ''}`; }, x.role);
      c.disabled = d.all_devices; grid.append(l);
    });
    det.append(grid); form.append(det);

    form.append(Object.assign(checkbox('Profile is on (its rules are checked)', d.enabled, v => { d.enabled = v; })[0], { className: 'cmp-chk wide' }));
    if (!d.id) {
      const [l] = checkbox('Start with the recommended rules', d.starter, v => { d.starter = v; }, 'Adds about 28 ordinary rules (Cisco and Huawei versions). You can edit or delete any of them.');
      l.className = 'cmp-chk wide'; form.append(l);
    }
    const e = errBox(); if (e) { e.classList.add('wide'); form.append(e); }
    const row = el('div', 'wide'); row.style.cssText = 'display:flex;gap:10px';
    row.append(btn(d.id ? 'Save changes' : 'Create profile', 'primary', async () => {
      const body = JSON.stringify({ name: d.name, description: d.description, all_devices: d.all_devices, roles: d.roles, devices: d.devices, enabled: d.enabled, starter: !!d.starter });
      P.formErr = '';
      const r = await call(() => api(d.id ? `/compliance/profiles/${d.id}` : '/compliance/profiles', { method: d.id ? 'PUT' : 'POST', body }), d.id ? 'Profile saved.' : 'Profile created.');
      if (r) { P.profileForm = null; if (!d.id) P.view = r.id; draw(); }
    }), btn('Cancel', 'ghost', () => { P.profileForm = null; P.formErr = ''; draw(); }));
    form.append(row); card.append(form); return card;
  }

  // ---- one profile
  function detailView(p) {
    const parts = [], card = el('div', 'card'), h = el('h2');
    h.append(el('span', null, p.name), el('span', 'pill ' + (p.enabled ? 'up' : ''), p.enabled ? 'On' : 'Off'));
    const acts = el('span', 'acts');
    acts.append(btn('← All profiles', 'ghost', () => { P.view = 'list'; P.profileForm = P.rule = null; P.picking = false; P.formErr = ''; draw(); }),
      btn('Edit profile', 'ghost', () => { P.profileForm = { ...p, starter: false }; P.formErr = ''; draw(); }),
      btn('Delete', 'ghost', async () => {
        if (!confirm(`Delete the profile “${p.name}” and its ${plural(p.rules.length, 'rule', 'rules')}? Devices it covered will no longer be checked against them.`)) return;
        const r = await call(() => api(`/compliance/profiles/${p.id}`, { method: 'DELETE' }), 'Profile deleted.'); if (r) { P.view = 'list'; draw(); }
      }));
    h.append(acts); card.append(h);
    const ml = el('div', 'meta-line'), mi = (l, t) => { const s = el('span', null, l + ' '); s.append(el('b', null, t)); return s; };
    ml.append(mi('Applies to', scopeText(p)), mi('Devices matched', String(p.device_ids.length)), mi('Last changed', fmt(p.updated_at)));
    card.append(ml);
    if (p.description) { const d = el('div', 'cmp-intro', p.description); d.style.padding = '10px 16px'; card.append(d); }
    if (p.device_ids.length) { const d = el('div', 'cmp-intro'); d.style.padding = '4px 16px 14px'; d.append(el('span', 'cmp-who', p.device_ids.join(', '))); card.append(d); }
    else if (p.enabled) { const b = el('div', 'banner'); b.append(el('span', null, 'No device currently matches this profile, so its rules are not checking anything.')); card.append(b); }
    parts.push(card);
    if (P.profileForm) parts.push(profileForm());
    if (P.rule) parts.push(ruleForm(p));
    if (P.picking) parts.push(templatePicker(p));
    parts.push(rulesCard(p));
    return parts;
  }

  function rulesCard(p) {
    const card = el('div', 'card scroll'), h = el('h2', null, 'Rules'); h.append(el('span', 'count', String(p.rules.length)));
    const acts = el('span', 'acts');
    acts.append(btn('Add from templates', 'ghost', openTemplates), btn('Add rule', 'primary', () => { P.rule = blankRule(); P.test = null; P.formErr = ''; draw(); }));
    h.append(acts); card.append(h);
    if (!p.rules.length) { const i = el('div', 'cmp-intro'); i.append(el('div', null, 'This profile has no rules yet. Add a rule to state what these devices must or must not have in their configuration, or start from a template.')); card.append(i); return card; }
    const t = el('table');
    t.innerHTML = '<thead><tr><th>Rule</th><th>Severity</th><th>Syntax</th><th>What it checks</th><th>On</th><th></th></tr></thead>';
    const tb = el('tbody');
    p.rules.forEach(r => {
      const tr = el('tr'); if (!r.enabled) tr.style.opacity = '.55';
      const sv = el('td'); sv.append(sevTag(r.severity));
      const on = el('td'), [, c] = checkbox('', r.enabled, async v => { P.formErr = ''; await call(() => api(`/compliance/rules/${r.id}`, { method: 'PUT', body: JSON.stringify({ ...r, enabled: v }) })); }); c.setAttribute('aria-label', `Rule on: ${r.title}`); on.append(c);
      const acts = el('td'), row = el('div', 'cmp-row-acts');
      row.append(btn('Edit', 'ghost sm', () => { P.rule = { ...r }; P.test = null; P.formErr = ''; draw(); window.scrollTo({ top: 0, behavior: 'smooth' }); }),
        btn('Delete', 'ghost sm', async () => { if (confirm(`Delete the rule “${r.title}”?`)) await call(() => api(`/compliance/rules/${r.id}`, { method: 'DELETE' }), 'Rule deleted.'); }));
      acts.append(row);
      const wh = el('td', 'wrap', sentence(r));
      tr.append(el('td', null, r.title), sv, el('td', null, FAM_LABEL[r.family]), wh, on, acts); tb.append(tr);
    });
    t.append(tb); card.append(t); return card;
  }

  // ---- add / edit a rule
  function ruleForm(p) {
    const d = P.rule, card = el('div', 'card'), form = el('div', 'cmp-form'), prev = el('div', 'cmp-sentence wide');
    card.append(el('h2', null, d.id ? 'Edit rule' : 'New rule'));
    const refresh = () => { prev.textContent = sentence(d); };
    const where = el('select', 'ctl'); [['top', 'Anywhere at the top level of the configuration'], ['section', 'Inside a named section']].forEach(([v, t]) => where.append(new Option(t, v)));
    if (!d._where) d._where = d.section ? 'section' : 'top';
    where.value = d._where;
    const sect = textInput(d, 'section', 'e.g. line vty'), sectField = field('Section name', sect, 'Every section whose name starts with this is checked, for example “line vty” covers “line vty 0 4” and “line vty 5 15”.');
    sectField.style.display = where.value === 'section' ? '' : 'none';
    where.onchange = () => { d._where = where.value; sectField.style.display = where.value === 'section' ? '' : 'none'; if (where.value === 'top') { d.section = ''; sect.value = ''; } refresh(); };
    sect.addEventListener('input', refresh);
    const pat = textInput(d, 'pattern', 'The text to look for'); pat.addEventListener('input', refresh);
    const modeHint = el('span', 'hint');
    const setHint = () => { modeHint.textContent = d.mode === 'regex' ? 'A regular expression, for example ^ntp server (10\\.0\\.0\\.1|10\\.0\\.0\\.2)$. Not case-sensitive.' : 'Not case-sensitive. Spaces at the start and end of lines are ignored.'; };
    setHint();
    form.append(
      field('Rule name', textInput(d, 'title', 'e.g. Remote access allows SSH only'), null, 'wide'),
      field('Severity', selectInput(d, 'severity', [['high', 'High'], ['medium', 'Medium'], ['low', 'Low']])),
      field('Configuration syntax', selectInput(d, 'family', [['any', 'Any (Cisco and Huawei)'], ['ios', 'Cisco IOS-style only'], ['vrp', 'Huawei VRP only']]), 'A rule written for one syntax shows “Not applicable” on devices of the other.'),
      field('The configuration', selectInput(d, 'kind', [['must_contain', 'must contain'], ['must_not_contain', 'must not contain']], refresh)),
      field('Where', where), sectField,
      field('A line that', selectInput(d, 'mode', [['exact', 'is exactly'], ['starts_with', 'starts with'], ['contains', 'contains'], ['regex', 'matches the pattern (regex)']], () => { setHint(); refresh(); })),
      field('Text to match', pat, null), modeHint);
    modeHint.style.alignSelf = 'center';
    refresh(); form.append(prev);
    const msg = el('textarea', 'ctl'); msg.value = d.message; msg.oninput = () => { d.message = msg.value; };
    const fix = el('textarea', 'ctl'); fix.value = d.fix; fix.oninput = () => { d.fix = fix.value; };
    form.append(field('Why it matters (shown when the rule fails)', msg, null, 'wide'), field('Suggested fix (shown when the rule fails)', fix, 'The commands an engineer would enter.', 'wide'));

    // try the rule on a real device before saving
    const tw = el('div', 'wide cmp-field'); tw.append(el('span', null, 'Try this rule on a device before saving'));
    const row = el('div', 'cmp-test'), ds = el('select', 'ctl'); ds.setAttribute('aria-label', 'Device to test on');
    // Only devices with a stored config can be tested. Devices this profile covers come first, so the default is a relevant one.
    const hasCfg = x => !ARCH_APP.S.cfg || !!ARCH_APP.S.cfg[x.id], inScope = x => p.device_ids.includes(x.id);
    const cands = P.data.devices.filter(hasCfg).sort((a, b) => inScope(b) - inScope(a));
    cands.forEach(x => ds.append(new Option(x.id + (inScope(x) ? '' : '  (not in this profile)'), x.id)));
    if (!cands.length) ds.append(new Option('No device has a stored configuration yet', ''));
    ds.value = cands.some(x => x.id === P.testDevice) ? P.testDevice : (cands[0] || {}).id || ''; P.testDevice = ds.value; ds.onchange = () => { P.testDevice = ds.value; };
    row.append(ds, btn('Test', 'ghost', async () => {
      P.testDevice = ds.value; P.formErr = '';
      try { P.test = await api('/compliance/rules/test', { method: 'POST', body: JSON.stringify({ rule: { ...d, section: d._where === 'section' ? d.section : '' }, device_id: ds.value }) }); }
      catch (e) { P.test = { error: e.message }; }
      draw();
    }));
    tw.append(row);
    if (P.test) {
      const out = el('div', 'cmp-test-out');
      if (P.test.error) out.append(el('div', 'cmp-err', P.test.error));
      else { const s = el('div'); s.append(pill(RULE_STATUS, P.test.status), el('span', null, ' ' + P.test.detail)); out.append(s); if (P.test.evidence.length) out.append(el('pre', 'cmp-pre', P.test.evidence.join('\n'))); }
      tw.append(out);
    }
    form.append(tw);

    const e = errBox(); if (e) { e.classList.add('wide'); form.append(e); }
    const acts = el('div', 'wide'); acts.style.cssText = 'display:flex;gap:10px';
    acts.append(btn(d.id ? 'Save rule' : 'Add rule', 'primary', async () => {
      P.formErr = '';
      const body = JSON.stringify({ title: d.title, severity: d.severity, family: d.family, kind: d.kind, section: d._where === 'section' ? d.section : '', mode: d.mode, pattern: d.pattern, message: d.message, fix: d.fix, enabled: d.enabled });
      const r = await call(() => api(d.id ? `/compliance/rules/${d.id}` : `/compliance/profiles/${p.id}/rules`, { method: d.id ? 'PUT' : 'POST', body }), 'Rule saved.');
      if (r) { P.rule = null; P.test = null; draw(); }
    }), btn('Cancel', 'ghost', () => { P.rule = null; P.test = null; P.formErr = ''; draw(); }));
    form.append(acts); card.append(form); return card;
  }

  // ---- copy rules from templates
  async function openTemplates() {
    P.picking = true; P.tplSel = new Set(); P.formErr = '';
    if (!P.templates) { try { P.templates = await api('/compliance/templates'); } catch (e) { P.formErr = e.message; P.picking = false; } }
    draw();
  }
  function templatePicker(p) {
    const card = el('div', 'card scroll'), h = el('h2', null, 'Add rules from templates'), acts = el('span', 'acts');
    const pick = fam => { P.templates.filter(t => t.family === fam).forEach(t => P.tplSel.add(t.id)); draw(); };
    acts.append(btn('Select all Cisco IOS-style', 'ghost sm', () => pick('ios')), btn('Select all Huawei VRP', 'ghost sm', () => pick('vrp')));
    h.append(acts); card.append(h);
    card.append(Object.assign(el('div', 'cmp-intro', 'Templates are only starting points. Each one becomes an ordinary rule in this profile that you can edit or delete.'), { style: 'padding:10px 16px' }));
    let group = null;
    (P.templates || []).forEach(t => {
      if (t.group !== group) { group = t.group; card.append(el('div', 'cmp-group', group)); }
      const row = el('div', 'cmp-tpl'), top = el('div', 'cmp-chk');
      const [l, c] = checkbox(t.title, P.tplSel.has(t.id), v => { v ? P.tplSel.add(t.id) : P.tplSel.delete(t.id); add.textContent = `Add selected (${P.tplSel.size})`; add.disabled = !P.tplSel.size; });
      top.append(l, sevTag(t.severity), el('small', null, FAM_LABEL[t.family]));
      row.append(top, el('div', 's', sentence(t))); card.append(row);
    });
    const foot = el('div'); foot.style.cssText = 'display:flex;gap:10px;padding:12px 16px';
    const add = btn(`Add selected (${P.tplSel.size})`, 'primary', async () => {
      const r = await call(() => api(`/compliance/profiles/${p.id}/templates`, { method: 'POST', body: JSON.stringify({ ids: [...P.tplSel] }) }), 'Rules added.');
      if (r) { P.picking = false; draw(); }
    });
    add.disabled = !P.tplSel.size;
    foot.append(add, btn('Cancel', 'ghost', () => { P.picking = false; draw(); }));
    const e = errBox(); if (e) card.append(e);
    card.append(foot); return card;
  }

  function draw() {
    if (!root) return;
    if (!P.data) { root.replaceChildren(el('div', 'empty', 'Loading…')); return; }
    let parts;
    if (P.view === 'list') parts = listView();
    else { const p = P.data.profiles.find(x => x.id === P.view); if (!p) { P.view = 'list'; return draw(); } parts = detailView(p); }
    parts.forEach((c, i) => { if (i > 0 && c.classList && c.classList.contains('card')) c.style.marginTop = '18px'; });
    root.replaceChildren(...parts);
  }

  /** Draws the Profiles & rules view into `container`. `changed` is called after any change so Results can refresh. */
  async function renderProfiles(container, changed) {
    root = container; onChange = changed || (() => {});
    draw();
    try { await loadProfiles(); } catch (e) { root.replaceChildren(el('div', 'cmp-err', `Could not load profiles: ${e.message}`)); return; }
    draw();
  }

  const isEditing = () => !!(P.profileForm || P.rule || P.picking);

  return { el, btn, fmt, plural, sevTag, pill, copy, sentence, scopeText, RULE_STATUS, SEV_LABEL, renderProfiles, isEditing };
})();
