/* Devices tab: device inventory and telemetry are loaded from the backend.
   Stored health and interface records are read without initiating a device poll.
   Sample data used by other modules remains separate from the Devices inventory. */
(() => {
  const { api } = ARCH, { S } = ARCH_APP, $ = id => document.getElementById(id), dlgAdd = $('dlg-add'), dlgRm = $('dlg-rm');
  const MOCK_LINKS = S.links.slice(), MOCK_CHECKS = S.checks.slice(), MOCK_TARGETS = S.targets.slice();

  function formatUptime(ticks) {
    if (ticks == null || ticks === '' || !Number.isFinite(Number(ticks)) || Number(ticks) < 0) return '—';

    let seconds = Math.floor(Number(ticks) / 100);
    const days = Math.floor(seconds / 86400);
    seconds %= 86400;
    const hours = Math.floor(seconds / 3600);
    seconds %= 3600;
    const minutes = Math.floor(seconds / 60);

    if (days) return `${days}d ${hours}h`;
    if (hours) return `${hours}h ${minutes}m`;
    return `${minutes}m`;
  }

  ARCH.loaders.push(async () => {
    const rows = await api('/devices');

    // Read actual scheduler state. This endpoint does not initiate polling.
    try {
      S.healthMonitoring = await api('/health-monitoring/status');
    } catch (error) {
      console.warn('Health scheduler status unavailable:', error.message);
      S.healthMonitoring = null;
    }

    const ids = new Set(rows.map(r => r.id));

    S.devices = await Promise.all(rows.map(async r => {
      const id = encodeURIComponent(r.id);

      // Read stored health and interface data only. These GET requests
      // do not initiate a device poll.
      const [healthResult, interfaceResult] = await Promise.allSettled([
        api(`/devices/${id}/health`),
        api(`/devices/${id}/interface-monitoring`)
      ]);

      const healthResponse =
        healthResult.status === 'fulfilled' ? healthResult.value : null;

      const health = healthResponse?.health || null;

      const interfaceResponse =
        interfaceResult.status === 'fulfilled' ? interfaceResult.value : null;

      const sysDescr = String(health?.sys_descr || '').trim();
      const descrParts = sysDescr.split(',').map(part => part.trim());

      // Use the configured model first. If it is empty, use the
      // platform/model component reported by SNMP sysDescr.
      const platform = r.model || descrParts[1] || '—';

      // Example: PLANET 7.5.3.2(R0004.1431)
      const deviceOs = descrParts.length >= 4
        ? `${descrParts[0]} ${descrParts[descrParts.length - 1]}`
        : sysDescr || '—';

      const ports = (interfaceResponse?.interfaces || [])
        .filter(p => Number(p.interface_type) === 6)
        .map(p => ({
          name: p.name || `Interface ${p.interface_index}`,
          interfaceIndex: Number(p.interface_index),
          speedBps: Number(p.speed_bps) || 0,
          desc: p.description || '',
          state: Number(p.oper_status) === 1
            ? 'up'
            : Number(p.oper_status) === 2
              ? 'down'
              : 'idle',
          busy: false,
          inMbps: p.in_mbps == null ? 0 : Number(p.in_mbps),
          outMbps: p.out_mbps == null ? 0 : Number(p.out_mbps)
        }));

      const reachable = health?.reachable == null
        ? null
        : Number(health.reachable) === 1;

      return {
        id: r.id,
        enabled: Boolean(r.enabled),
        healthCollectedAt: health?.collected_at || null,
        role: r.role || 'Access',
        model: platform,
        platform,
        deviceOs,
        ip: r.ip,
        site: r.site || undefined,
        location: r.site || '—',
        driver: r.driver,
        poll_interval: r.poll_interval,
        snmp_version: r.snmp_version,
        ssh_user: r.ssh_user,
        has_ssh_password: r.has_ssh_password,
        has_snmp: r.has_snmp,

        state: reachable === null
          ? 'pending'
          : reachable ? 'up' : 'down',
        polled: health !== null,

        up: formatUptime(health?.uptime_ticks),

        sfp: 0,
        sfpUp: 0,
        ports,
        interfacesAvailable: Boolean(interfaceResponse?.ok),
        trafficHistoryAvailable: false
      };
    }));

    // Sample topology/checks only make sense for devices that exist.
    S.links = MOCK_LINKS.filter(l => ids.has(l.a) && ids.has(l.b));
    S.checks = MOCK_CHECKS.filter(c => ids.has(c.host));
    S.targets = MOCK_TARGETS.filter(t => !t.dev || ids.has(t.dev));
    S.sessions = (S.sessions || []).filter(s => ids.has(s.dev));
  });

  const payload = () => ({
    host: $('a-host').value.trim(), ip: $('a-ip').value.trim(), driver: $('a-drv').value, role: $('a-role').value, site: $('a-site').value.trim(),
    poll_interval: $('a-poll').value, snmp_version: $('a-snmp').value, snmp_community: $('a-comm').value,
    snmp_v3_user: $('a-v3').value.trim(), snmp_v3_sec: $('a-v3-sec').value, snmp_v3_auth: $('a-v3-auth').value, snmp_v3_priv: $('a-v3-priv').value,
    snmp_v3_key: $('a-v3-key').value, snmp_v3_privkey: $('a-v3-privkey').value,
    ssh_user: $('a-user').value.trim(), ssh_password: $('a-pass').value, ssh_enable: $('a-enable').value,
  });

  const online = (id, real) => { const orig = $(id).onclick; $(id).onclick = e => ARCH.online ? real(e) : orig && orig.call($(id), e); };

  online('a-test', async () => {
    if (!ARCH_APP.validateAdd()) return;
    const editId = dlgAdd.dataset.mode === 'edit' ? dlgAdd.dataset.deviceId : null;
    const route = editId
      ? `/devices/${encodeURIComponent(editId)}/test`
      : '/devices/test';

    const b = $('a-test'); b.disabled = true;
    ARCH_APP.showResult(true, ['Testing connection…']);

    try {
      const r = await api(route, {
        method: 'POST',
        body: JSON.stringify(payload())
      });
      ARCH_APP.showResult(r.ok, r.lines);
    } catch (e) {
      ARCH_APP.showResult(false, [e.message]);
    } finally {
      b.disabled = false;
    }
  });

  online('a-save', async () => {
    const v = ARCH_APP.validateAdd();
    if (!v) return;

    const editId = dlgAdd.dataset.mode === 'edit' ? dlgAdd.dataset.deviceId : null;
    const b = $('a-save');
    b.disabled = true;

    try {
      if (editId) {
        await api(`/devices/${encodeURIComponent(editId)}`, {
          method: 'PUT',
          body: JSON.stringify(payload())
        });

        dlgAdd.close();
        ARCH_APP.toast(`${editId} updated. Configuration backup scheduled…`);
      } else {
        await api('/devices', {
          method: 'POST',
          body: JSON.stringify(payload())
        });

        dlgAdd.close();
        ARCH_APP.toast(`${v.host} added. Running the first configuration backup…`);
      }

      await ARCH.refresh();
      setTimeout(ARCH.refresh, 4000);
      setTimeout(ARCH.refresh, 12000);
    } catch (e) {
      ARCH_APP.showResult(false, [e.message]);
    } finally {
      b.disabled = false;
    }
  });

  online('rm-ok', async () => {
    const id = dlgRm.dataset.id, purge = $('rm-hist').checked;
    try {
      await api(`/devices/${encodeURIComponent(id)}?purge=${purge}`, { method: 'DELETE' });
      dlgRm.close(); ARCH_APP.toast(`${id} removed.`);
      await ARCH.refresh(); if (ARCH_APP.active === 'device') ARCH_APP.nav('devices');
    } catch (e) { ARCH_APP.toast(`Could not remove ${id}: ${e.message}`); }
  });
})();
