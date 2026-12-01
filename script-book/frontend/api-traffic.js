(() => {
  const { RENDER } = ARCH_APP;

  const state = {
    range: '24h',
    loading: false,
    error: null,
    dashboard: null,
    search: '',
    flowPage: 0
  };

  const flowPageSize = 10;

  const rangeHours = {
    '1h': 1,
    '6h': 6,
    '24h': 24,
    '7d': 168
  };

  const protocolColors = [
    '#4fc3d9', '#3fb98a', '#e8a33d', '#a78bfa',
    '#e879a9', '#60a5fa', '#c084fc', '#94a3b8'
  ];

  const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);

  const number = value => Number(value || 0).toLocaleString();

  function formatBytes(value) {
    const bytes = Number(value || 0);
    if (bytes <= 0) return '0 B';

    const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
    const index = Math.min(
      Math.floor(Math.log(bytes) / Math.log(1024)),
      units.length - 1
    );

    return `${(bytes / Math.pow(1024, index)).toFixed(index >= 3 ? 2 : 1)} ${units[index]}`;
  }

  function protocolName(number) {
    const names = {
      1: 'ICMP',
      2: 'IGMP',
      6: 'TCP',
      17: 'UDP',
      41: 'IPv6',
      47: 'GRE',
      58: 'ICMPv6',
      89: 'OSPF',
      132: 'SCTP'
    };

    return names[number] || `IP protocol ${number}`;
  }

  function formatTimestamp(value) {
    if (!value) return '—';

    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return String(value);

    return date.toLocaleString();
  }

  function formatTime(value) {
    if (!value) return '—';

    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return String(value);

    return date.toLocaleTimeString();
  }

  function dashboard() {
    return state.dashboard || {
      summary: {},
      trends: [],
      protocols: [],
      talkers: [],
      destinations: [],
      applications: [],
      leaders: [],
      flows: []
    };
  }

  async function loadData() {
    state.loading = true;
    state.error = null;

    try {
      const hours = rangeHours[state.range];

      state.dashboard = await ARCH.api(
        `/traffic/dashboard?hours=${hours}&limit=10&flow_limit=${flowPageSize}&offset=${state.flowPage * flowPageSize}`
      );
    } catch (error) {
      state.dashboard = null;
      state.error = error.message || 'Unable to retrieve traffic data.';
    } finally {
      state.loading = false;
    }
  }

  function emptyMessage(message, columns = 1) {
    return `
      <tr>
        <td colspan="${columns}" class="traffic-empty">
          ${esc(message)}
        </td>
      </tr>`;
  }

  function tableRows(items, columns, message = 'No flow records received for this period.') {
    if (!items || !items.length) return emptyMessage(message, columns.length);

    return items.map(item => `
      <tr>
        ${columns.map(column => `
          <td>${column.render
            ? column.render(item)
            : esc(item[column.key])}</td>
        `).join('')}
      </tr>
    `).join('');
  }

  function trendChart() {
    const trends = dashboard().trends || [];

    if (!trends.length) {
      return `<div class="traffic-chart-empty">No flow data received for the selected period.</div>`;
    }

    const width = 760;
    const height = 170;
    const left = 62;
    const right = 12;
    const top = 12;
    const bottom = 26;
    const plotWidth = width - left - right;
    const plotHeight = height - top - bottom;

    const values = trends.map(item => Number(item.bytes || 0));
    const maxValue = Math.max(...values, 1);
    const scaleMax = maxValue * 1.15;

    const points = values.map((value, index) => {
      const x = left + (
        trends.length === 1
          ? plotWidth / 2
          : index * plotWidth / (trends.length - 1)
      );
      const y = top + plotHeight - (value / scaleMax) * plotHeight;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    }).join(' ');

    const grid = [0, 0.25, 0.5, 0.75, 1].map(ratio => {
      const y = top + plotHeight - ratio * plotHeight;
      const value = scaleMax * ratio;

      return `
        <line x1="${left}" y1="${y}" x2="${width - right}" y2="${y}" class="traffic-grid"/>
        <text x="${left - 8}" y="${y + 4}" text-anchor="end" class="traffic-axis">
          ${esc(formatBytes(value))}
        </text>`;
    }).join('');

    const labelIndexes = [...new Set([
      0,
      Math.floor((trends.length - 1) / 2),
      trends.length - 1
    ])];

    const labels = labelIndexes.map(index => {
      const x = left + (
        trends.length === 1
          ? plotWidth / 2
          : index * plotWidth / (trends.length - 1)
      );

      const timestamp = trends[index].timestamp;
      const date = new Date(timestamp);
      const label = Number.isNaN(date.getTime())
        ? timestamp
        : date.toLocaleString();

      return `
        <text x="${x}" y="${height - 6}" text-anchor="middle" class="traffic-axis">
          ${esc(label)}
        </text>`;
    }).join('');

    return `
      <svg viewBox="0 0 ${width} ${height}" preserveAspectRatio="none"
           role="img" aria-label="Actual total traffic volume trend">
        ${grid}
        ${labels}
        <polyline points="${points}" class="traffic-line-total"/>
      </svg>`;
  }

  function protocolPie() {
    const protocols = dashboard().protocols || [];
    const total = protocols.reduce(
      (sum, item) => sum + Number(item.bytes || 0), 0
    );

    if (!protocols.length || total <= 0) {
      return `<div class="traffic-chart-empty">No protocol data available.</div>`;
    }

    let angle = -90;

    const slices = protocols.map((item, index) => {
      const bytes = Number(item.bytes || 0);
      const share = bytes / total;
      const start = angle;
      const end = angle + share * 360;
      angle = end;

      const rad = value => value * Math.PI / 180;
      const x1 = 100 + 82 * Math.cos(rad(start));
      const y1 = 100 + 82 * Math.sin(rad(start));
      const x2 = 100 + 82 * Math.cos(rad(end));
      const y2 = 100 + 82 * Math.sin(rad(end));

      if (share >= 0.999999) {
        return `<circle cx="100" cy="100" r="82"
          fill="${protocolColors[index % protocolColors.length]}"/>`;
      }

      const largeArc = share > 0.5 ? 1 : 0;

      return `
        <path d="M 100 100 L ${x1} ${y1}
          A 82 82 0 ${largeArc} 1 ${x2} ${y2} Z"
          fill="${protocolColors[index % protocolColors.length]}"
          stroke="var(--panel)" stroke-width="2"/>`;
    }).join('');

    return `
      <svg viewBox="0 0 200 200" role="img"
           aria-label="Actual protocol distribution">
        ${slices}
      </svg>`;
  }

  function protocolRows() {
    const protocols = dashboard().protocols || [];
    const total = protocols.reduce(
      (sum, item) => sum + Number(item.bytes || 0), 0
    );

    if (!protocols.length) {
      return `<div class="traffic-chart-empty">No protocol records available.</div>`;
    }

    return protocols.map((item, index) => {
      const percent = total
        ? Number(item.bytes || 0) / total * 100
        : 0;

      return `
        <div class="traffic-protocol-row">
          <span class="traffic-protocol-name">
            <i style="background:${protocolColors[index % protocolColors.length]}"></i>
            ${esc(item.protocol)}
          </span>
          <span>
            ${percent.toFixed(1)}%
            <span class="traffic-muted">(${formatBytes(item.bytes)})</span>
          </span>
        </div>`;
    }).join('');
  }

  function render() {
    const view = document.getElementById('view-traffic');
    if (!view) return;

    const data = dashboard();
    const summary = data.summary || {};
    const inbound = summary.directional_traffic?.inbound_bytes;
    const outbound = summary.directional_traffic?.outbound_bytes;

    const applications = (data.applications || []).map(item => ({
      ...item,
      protocol: protocolName(item.protocol_number),
      port: item.destination_port,
      bytes: formatBytes(item.bytes),
      percent: summary.total_bytes
        ? `${(Number(item.bytes || 0) / Number(summary.total_bytes) * 100).toFixed(1)}%`
        : '—'
    }));

    const leaders = (data.leaders || []).map(item => ({
      ...item,
      source: item.ip_src,
      destination: item.ip_dst,
      service: `${protocolName(item.protocol_number)} / ${item.destination_port}`,
      bytes: formatBytes(item.bytes)
    }));

    const talkers = (data.talkers || []).map(item => ({
      ...item,
      ip: item.ip_src,
      name: 'Not mapped',
      site: '—',
      bytes: formatBytes(item.bytes),
      flows: number(item.flows)
    }));

    const destinations = (data.destinations || []).map(item => ({
      ...item,
      ip: item.ip_dst,
      name: '—',
      bytes: formatBytes(item.bytes),
      flows: number(item.flows)
    }));

    const flows = (data.flows || []).map(item => ({
      ...item,
      time: formatTime(item.stamp_inserted),
      src: item.ip_src,
      sport: item.source_port,
      dst: item.ip_dst,
      dport: item.destination_port,
      proto: protocolName(item.protocol_number),
      packets: number(item.packets),
      bytes: formatBytes(item.bytes)
    }));

    const filteredFlows = flows.filter(item => {
      const searchable = [
        item.time, item.src, item.sport, item.dst,
        item.dport, item.proto, item.packets, item.bytes
      ].join(' ').toLowerCase();

      return searchable.includes(state.search.toLowerCase());
    });

    const totalRecords = Number(summary.records || 0);
    const pageCount = Math.max(1, Math.ceil(totalRecords / flowPageSize));
    const currentPage = state.flowPage + 1;
    const startRecord = totalRecords ? state.flowPage * flowPageSize + 1 : 0;
    const endRecord = state.flowPage * flowPageSize + flows.length;

    const errorBanner = state.error
      ? `<div class="traffic-status-banner traffic-error">
           <span class="traffic-status-dot"></span>
           <span><strong>TRAFFIC DATA UNAVAILABLE</strong> — ${esc(state.error)}</span>
         </div>`
      : `
        <div class="traffic-status-banner">
          <span class="traffic-status-dot"></span>
          <span>
            <strong>${summary.records ? 'LIVE FLOW DATA' : 'AWAITING FLOW DATA'}</strong>
            — ${summary.records
              ? `${number(summary.records)} accounting records retrieved from PostgreSQL.`
              : 'Connected to the flow database, but no flow records have been received.'}
          </span>
        </div>`;

    view.innerHTML = `
      <style>
        .traffic-status-banner {
          display:flex; align-items:center; gap:10px; padding:11px 14px;
          margin-bottom:16px; border:1px solid var(--line);
          border-radius:9px; background:var(--panel-2); color:var(--ink-2);
          font-size:12px;
        }
        .traffic-status-dot {
          width:8px; height:8px; border-radius:50%;
          background:var(--up); flex:none;
        }
        .traffic-error { border-color:var(--warn); }
        .traffic-error .traffic-status-dot { background:var(--warn); }
        .traffic-kpis { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:12px; margin-bottom:16px; }
        .traffic-kpi { min-width:0; padding:20px; }
        .traffic-kpi-label { color:var(--ink-2); font-size:12px; margin-bottom:9px; }
        .traffic-kpi-value { font-size:25px; font-weight:700; color:var(--ink); }
        .traffic-kpi-note { color:var(--ink-3); font-size:11px; margin-top:7px; }
        .traffic-grid-2 { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:18px; margin-bottom:18px; }
        .traffic-grid { stroke:var(--line-soft); stroke-width:1; stroke-dasharray:3 4; }
        .traffic-axis { fill:var(--ink-3); font-size:8px; }
        .traffic-line-total { fill:none; stroke:var(--accent); stroke-width:2.6; stroke-linecap:round; stroke-linejoin:round; }
        .traffic-legend { display:flex; flex-wrap:wrap; gap:16px; margin:8px 0 0 40px; font-size:11px; color:var(--ink-2); }
        .traffic-legend span { display:flex; align-items:center; gap:6px; }
        .traffic-legend i { width:9px; height:9px; border-radius:50%; display:inline-block; }
        .traffic-range { display:flex; gap:5px; }
        .traffic-range button { border:1px solid var(--line); background:var(--panel-2); color:var(--ink-2); border-radius:6px; padding:5px 9px; cursor:pointer; font-size:11px; }
        .traffic-range button.active { background:var(--accent); color:#071820; border-color:var(--accent); }
        .traffic-protocol-layout { display:flex; align-items:center; justify-content:space-around; gap:12px; min-height:210px; }
        .traffic-pie { width:min(190px,48%); flex:none; }
        .traffic-protocol-list { flex:1; min-width:0; }
        .traffic-protocol-row { display:flex; justify-content:space-between; align-items:center; gap:8px; padding:9px 0; border-bottom:1px solid var(--line-soft); font-size:12px; }
        .traffic-protocol-name { display:flex; align-items:center; gap:7px; color:var(--ink); }
        .traffic-protocol-name i { width:9px; height:9px; border-radius:2px; flex:none; }
        .traffic-muted { color:var(--ink-3); }
        .traffic-search { max-width:260px; width:100%; padding:8px 10px; border:1px solid var(--line); border-radius:7px; background:var(--panel-2); color:var(--ink); }
        .traffic-table-wrap { overflow-x:auto; }
        .traffic-table-wrap table { width:100%; border-collapse:collapse; white-space:nowrap; }
        .traffic-table-wrap th,.traffic-table-wrap td { padding:10px 11px; text-align:left; border-bottom:1px solid var(--line-soft); font-size:12px; }
        .traffic-table-wrap th { color:var(--ink-2); font-weight:600; }
        .traffic-table-wrap td { color:var(--ink); }
        .traffic-table-wrap tr:last-child td { border-bottom:0; }
        .traffic-proto-pill { display:inline-block; padding:3px 7px; border-radius:5px; background:var(--panel-2); border:1px solid var(--line); font-size:10px; }
        .traffic-section { padding:20px; margin-bottom:18px; }
        .traffic-section .sectionhead { display:flex; align-items:center; justify-content:space-between; gap:12px; flex-wrap:wrap; }
        .traffic-section .sectionhead h3 { margin:0; }
        .traffic-section > .sectionhead { margin-bottom:16px; }
        .traffic-section .traffic-chart { padding:8px 6px 4px; }
        .traffic-section .traffic-chart svg { width:100%; height:190px; display:block; }
        .traffic-section .traffic-table-wrap { margin-top:4px; }
        .traffic-section .traffic-table-wrap th { padding:12px 13px; }
        .traffic-section .traffic-table-wrap td { padding:12px 13px; }
        .traffic-small-note { color:var(--ink-3); font-size:11px; }
        .traffic-pagination { display:flex; align-items:center; justify-content:space-between; gap:12px; flex-wrap:wrap; margin-top:14px; }
        .traffic-pagination-controls { display:flex; align-items:center; gap:8px; }
        .traffic-page-button { border:1px solid var(--line); background:var(--panel-2); color:var(--ink); border-radius:6px; padding:7px 12px; cursor:pointer; font-size:11px; }
        .traffic-page-button:disabled { opacity:.4; cursor:not-allowed; }
        .traffic-page-indicator { color:var(--ink-2); font-size:11px; }
        .traffic-empty,.traffic-chart-empty { color:var(--ink-3)!important; text-align:center!important; padding:28px 12px!important; font-size:12px; }
        .traffic-chart-empty { width:100%; }
        .traffic-refresh { border:1px solid var(--line); background:var(--panel-2); color:var(--ink-2); border-radius:6px; padding:6px 10px; cursor:pointer; font-size:11px; }
        .traffic-refresh:disabled { opacity:.55; cursor:wait; }
        @media(max-width:900px) {
          .traffic-kpis { grid-template-columns:repeat(2,minmax(0,1fr)); }
          .traffic-grid-2 { grid-template-columns:1fr; }
        }
        @media(max-width:520px) {
          .traffic-section { padding:14px; }
          .traffic-kpi { padding:14px; }
          .traffic-kpi-value { font-size:20px; }
          .traffic-protocol-layout { flex-direction:column; }
          .traffic-pie { width:160px; }
        }
      </style>

      ${errorBanner}

      <div class="traffic-kpis">
        <div class="card traffic-kpi">
          <div class="traffic-kpi-label">Total Traffic</div>
          <div class="traffic-kpi-value">${formatBytes(summary.total_bytes)}</div>
          <div class="traffic-kpi-note">Actual recorded traffic volume</div>
        </div>
        <div class="card traffic-kpi">
          <div class="traffic-kpi-label">Inbound Traffic</div>
          <div class="traffic-kpi-value">${inbound == null ? 'Unavailable' : formatBytes(inbound)}</div>
          <div class="traffic-kpi-note">Direction not identified by current flow records</div>
        </div>
        <div class="card traffic-kpi">
          <div class="traffic-kpi-label">Outbound Traffic</div>
          <div class="traffic-kpi-value">${outbound == null ? 'Unavailable' : formatBytes(outbound)}</div>
          <div class="traffic-kpi-note">Direction not identified by current flow records</div>
        </div>
        <div class="card traffic-kpi">
          <div class="traffic-kpi-label">Total Flows</div>
          <div class="traffic-kpi-value">${number(summary.total_flows)}</div>
          <div class="traffic-kpi-note">Actual recorded flow count</div>
        </div>
      </div>

      <div class="card traffic-section">
        <div class="sectionhead">
          <h3>Traffic Trends</h3>
          <div style="display:flex;align-items:center;gap:8px">
            <div class="traffic-range">
              ${['1h','6h','24h','7d'].map(range =>
                `<button type="button" data-traffic-range="${range}" class="${state.range === range ? 'active' : ''}">${range}</button>`
              ).join('')}
            </div>
            <button type="button" class="traffic-refresh" data-traffic-refresh ${state.loading ? 'disabled' : ''}>
              ${state.loading ? 'Loading…' : 'Refresh'}
            </button>
          </div>
        </div>
        <div class="traffic-chart">${trendChart()}</div>
        <div class="traffic-legend">
          <span><i style="background:var(--accent)"></i>Total recorded traffic</span>
          <span class="traffic-muted">Actual flow accounting bytes</span>
        </div>
      </div>

      <div class="traffic-grid-2">
        <div class="card traffic-section">
          <div class="sectionhead"><h3>Protocol Distribution</h3></div>
          <div class="traffic-protocol-layout">
            <div class="traffic-pie">${protocolPie()}</div>
            <div class="traffic-protocol-list">${protocolRows()}</div>
          </div>
          <div class="traffic-small-note">Shares are calculated across the protocols returned by the database.</div>
        </div>

        <div class="card traffic-section">
          <div class="sectionhead">
            <h3>Top Applications / Ports</h3>
            <span class="traffic-small-note">Application inferred from destination port</span>
          </div>
          <div class="traffic-table-wrap">
            <table>
              <thead><tr><th>Application</th><th>Protocol</th><th>Port</th><th>Volume</th><th>Share</th></tr></thead>
              <tbody>${tableRows(applications, [
                { key:'application' }, { key:'protocol' }, { key:'port' }, { key:'bytes' }, { key:'percent' }
              ])}</tbody>
            </table>
          </div>
          <div class="traffic-small-note" style="margin-top:10px">Port-based classification is indicative; it does not guarantee application identification.</div>
        </div>
      </div>

      <div class="traffic-grid-2">
        <div class="card traffic-section">
          <div class="sectionhead"><h3>Top Talkers</h3><span class="traffic-small-note">Highest source traffic</span></div>
          <div class="traffic-table-wrap">
            <table>
              <thead><tr><th>Source IP</th><th>Device / Host</th><th>Site</th><th>Traffic</th><th>Flows</th></tr></thead>
              <tbody>${tableRows(talkers, [
                { key:'ip' }, { key:'name' }, { key:'site' }, { key:'bytes' }, { key:'flows' }
              ])}</tbody>
            </table>
          </div>
        </div>

        <div class="card traffic-section">
          <div class="sectionhead"><h3>Top Destinations</h3><span class="traffic-small-note">Highest destination traffic</span></div>
          <div class="traffic-table-wrap">
            <table>
              <thead><tr><th>Destination IP</th><th>Description</th><th>Traffic</th><th>Flows</th></tr></thead>
              <tbody>${tableRows(destinations, [
                { key:'ip' }, { key:'name' }, { key:'bytes' }, { key:'flows' }
              ])}</tbody>
            </table>
          </div>
        </div>
      </div>

      <div class="card traffic-section">
        <div class="sectionhead"><h3>Traffic Leaders</h3><span class="traffic-small-note">Largest source-to-destination conversations</span></div>
        <div class="traffic-table-wrap">
          <table>
            <thead><tr><th>Source</th><th>Destination</th><th>Service</th><th>Traffic Volume</th></tr></thead>
            <tbody>${tableRows(leaders, [
              { key:'source' }, { key:'destination' }, { key:'service' }, { key:'bytes' }
            ])}</tbody>
          </table>
        </div>
      </div>

      <div class="card traffic-section">
        <div class="sectionhead">
          <h3>Flow Records</h3>
          <input class="traffic-search" id="traffic-flow-search" type="search"
                 placeholder="Search IP, port or protocol..."
                 aria-label="Search flow records" value="${esc(state.search)}">
        </div>
        <div class="traffic-table-wrap">
          <table id="traffic-flow-table">
            <thead>
              <tr><th>Time</th><th>Source</th><th>Src Port</th><th>Destination</th><th>Dst Port</th><th>Protocol</th><th>Packets</th><th>Bytes</th></tr>
            </thead>
            <tbody>
              ${tableRows(filteredFlows, [
                { key:'time' }, { key:'src' }, { key:'sport' }, { key:'dst' }, { key:'dport' },
                { render:item => `<span class="traffic-proto-pill">${esc(item.proto)}</span>` },
                { key:'packets' }, { key:'bytes' }
              ])}
            </tbody>
          </table>
        </div>
        <div class="traffic-pagination">
          <div class="traffic-small-note">
            Showing records ${startRecord.toLocaleString()}–${endRecord.toLocaleString()}
            of ${totalRecords.toLocaleString()}.
            Search filters this page.
          </div>
          <div class="traffic-pagination-controls">
            <button class="traffic-page-button" data-traffic-page="prev"
                    ${currentPage <= 1 ? 'disabled' : ''}>Previous</button>
            <span class="traffic-page-indicator">
              Page ${currentPage} of ${pageCount}
            </span>
            <button class="traffic-page-button" data-traffic-page="next"
                    ${currentPage >= pageCount ? 'disabled' : ''}>Next</button>
          </div>
        </div>
      </div>
    `;

    view.querySelectorAll('[data-traffic-range]').forEach(button => {
      button.addEventListener('click', async () => {
        const selected = button.dataset.trafficRange;
        if (selected === state.range || state.loading) return;

        state.range = selected;
        state.search = '';
        state.flowPage = 0;
        await loadData();
        render();
      });
    });

    const refresh = view.querySelector('[data-traffic-refresh]');
    if (refresh) {
      refresh.addEventListener('click', async () => {
        if (state.loading) return;
        await loadData();
        render();
      });
    }

    view.querySelectorAll('[data-traffic-page]').forEach(button => {
      button.addEventListener('click', async () => {
        if (state.loading || button.disabled) return;

        state.flowPage += button.dataset.trafficPage === 'next' ? 1 : -1;
        state.flowPage = Math.max(0, state.flowPage);

        await loadData();
        render();
      });
    });

    const search = view.querySelector('#traffic-flow-search');
    if (search) {
      search.addEventListener('input', () => {
        state.search = search.value;
        const term = state.search.toLowerCase().trim();

        view.querySelectorAll('#traffic-flow-table tbody tr').forEach(row => {
          row.hidden = !row.textContent.toLowerCase().includes(term);
        });
      });
    }
  }

  ARCH.loaders.push(loadData);
  RENDER.traffic = render;
})();
