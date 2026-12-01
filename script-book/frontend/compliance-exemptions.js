/* Compliance: the Exemptions view. Every exception in one place, for audit: who granted it, why, until when,
   and whether it is still needed. Exemptions are created from a failing rule on the Results view. */
(() => {
  const { api } = ARCH, { toast } = ARCH_APP, { el, btn, fmt, plural, sevTag, pill } = ARCH_CMP;
  const STATE = {
    needed: ['', 'In effect'], not_needed: ['warn', 'No longer needed'], expired: ['down', 'Expired'], idle: ['', 'Rule not applying'],
  };
  const STATE_HELP = {
    needed: 'The rule fails on this device and the exemption is excusing it.',
    not_needed: 'The rule now passes on this device. Consider removing the exemption so it cannot hide a future regression.',
    expired: 'The expiry date has passed, so the rule is being enforced again and the failure shows on the Results view.',
    idle: 'The rule is switched off, not written for this device\u2019s syntax, or its profile no longer covers the device.',
  };
  const date = iso => iso ? new Date(iso).toLocaleDateString(undefined, { dateStyle: 'medium' }) : '—';
  const attention = e => (e.state === 'expired' ? 0 : e.state === 'not_needed' ? 1 : e.days_left != null && e.days_left <= 7 ? 2 : 3);

  /** Draws the Exemptions view into `container`. `changed()` refreshes Results; `openDevice(id)` jumps to a device there. */
  async function renderExemptions(container, changed, openDevice) {
    container.replaceChildren(el('div', 'empty', 'Loading…'));
    let list;
    try { list = await api('/compliance/exemptions'); }
    catch (e) { container.replaceChildren(el('div', 'cmp-err', `Could not load exemptions: ${e.message}`)); return; }

    const card = el('div', 'card scroll'), h = el('h2', null, 'Exemptions');
    h.append(el('span', 'count', String(list.length))); card.append(h);
    if (!list.length) {
      const i = el('div', 'cmp-intro');
      i.append(el('div', null, 'No exemptions. Every failing rule is being counted against its device.'),
        el('div', null, 'To excuse a device from a rule, open the failing rule on the Results tab and choose “Exempt this device”. You will be asked for a reason, and can set an end date so the exception does not become permanent by accident.'));
      card.append(i); container.replaceChildren(card); return;
    }
    const counts = { expired: 0, not_needed: 0, soon: 0 };
    list.forEach(e => { if (e.state === 'expired') counts.expired++; else if (e.state === 'not_needed') counts.not_needed++; else if (e.days_left != null && e.days_left <= 7) counts.soon++; });
    const bits = [counts.expired && `${plural(counts.expired, 'exemption has', 'exemptions have')} expired`, counts.not_needed && `${plural(counts.not_needed, 'exemption is', 'exemptions are')} no longer needed`,
      counts.soon && `${plural(counts.soon, 'exemption ends', 'exemptions end')} within 7 days`].filter(Boolean);
    if (bits.length) { const b = el('div', 'banner'); b.append(el('span', null, bits.join('. ') + '.')); card.append(b); }

    const t = el('table');
    t.innerHTML = '<thead><tr><th>Device</th><th>Rule</th><th>Reason</th><th>Granted</th><th>Expires</th><th>State</th><th></th></tr></thead>';
    const tb = el('tbody');
    [...list].sort((a, b) => attention(a) - attention(b) || a.device_id.localeCompare(b.device_id)).forEach(e => {
      const tr = el('tr');
      const dev = el('td'); dev.append(btn(e.device_id, 'ghost sm', () => openDevice(e.device_id)));
      const rule = el('td', 'wrap'); rule.append(el('div', null, e.rule_title), el('small', null, e.profile)); rule.lastChild.style.color = 'var(--ink-3)';
      const sv = el('div'); sv.style.marginTop = '4px'; sv.append(sevTag(e.severity)); rule.append(sv);
      const who = el('td', 'wrap', `${date(e.created_at)}`); who.append(el('div', null, `by ${e.created_by || 'unknown'}`)); who.lastChild.style.cssText = 'color:var(--ink-3);font-size:12px';
      const exp = el('td', 'wrap', e.expires_at ? date(e.expires_at) : 'Never');
      if (e.days_left != null) { const d = el('div', null, e.days_left === 0 ? 'ends today' : `in ${plural(e.days_left, 'day', 'days')}`); d.style.cssText = 'color:var(--ink-3);font-size:12px'; exp.append(d); }
      const st = el('td'); const p = pill(STATE, e.state); p.title = STATE_HELP[e.state]; st.append(p);
      const act = el('td'); act.append(btn('Remove', 'ghost sm', async () => {
        if (!confirm(`Remove the exemption of ${e.device_id} from “${e.rule_title}”? The rule will be enforced on that device again.`)) return;
        try { await api(`/compliance/exemptions/${e.id}`, { method: 'DELETE' }); ARCH_CMP.invalidateTrend(); changed(); toast('Exemption removed.'); }
        catch (err) { toast(err.message); }
        renderExemptions(container, changed, openDevice);
      }));
      tr.append(dev, rule, el('td', 'wrap', e.reason), who, exp, st, act); tb.append(tr);
    });
    t.append(tb); card.append(t); container.replaceChildren(card);
  }

  ARCH_CMP.renderExemptions = renderExemptions;
})();
