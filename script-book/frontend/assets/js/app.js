(() => {
'use strict';
const HOOK = window.ARCH_HOOKS = {};   // the backend modules (api-*.js) plug in here
const $ = id => document.getElementById(id);
const el = (tag, cls, txt) => { const n = document.createElement(tag); if (cls) n.className = cls; if (txt != null) n.textContent = txt; return n; };
const svg = (t, a) => { const n = document.createElementNS('http://www.w3.org/2000/svg', t); for (const k in a) n.setAttribute(k, a[k]); return n; };
const put = (node, ...kids) => node.replaceChildren(...kids.flat(Infinity).filter(k => k != null && k !== false));
const pad = n => String(n).padStart(2, '0');
const nowStr = () => { const d = new Date(); return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; };
const rnd = seed => () => (seed = seed * 16807 % 2147483647) / 2147483647;
const hash = s => { let h = 7; for (const c of s) h = (h * 31 + c.charCodeAt(0)) % 2147483000; return h + 1; };
const gauss = r => Math.sqrt(-2 * Math.log(r() || 1e-9)) * Math.cos(2 * Math.PI * r());
const btn = (label, cls, fn) => { const b = el('button', cls, label); b.type = 'button'; if (fn) b.onclick = fn; return b; };
let toastTimer;
function toast(msg) {
  document.querySelectorAll('.toast').forEach(t => t.remove());
  const t = el('div', 'toast', msg); t.setAttribute('role', 'status'); document.body.append(t);
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.remove(), 3200);
}

/* =====================================================================
   Sample data
   ===================================================================== */
function ports(n, upCount, opts = {}) {
  const r = rnd(n * 7 + upCount + 3), out = [];
  for (let i = 1; i <= n; i++) {
    let state = i <= upCount ? 'up' : 'idle';
    if (opts.warn && opts.warn.includes(i)) state = 'warn';
    if (opts.down && opts.down.includes(i)) state = 'down';
    const up = state === 'up' || state === 'warn';
    out.push({
      n: i, state, name: `Gi1/0/${i}`,
      desc: i <= upCount ? (opts.desc && opts.desc[i]) || `access port ${i}` : '',
      vlan: i <= upCount ? [10, 20, 30, 40][i % 4] : '',
      inMbps: up ? +(r() * (opts.busy && opts.busy.includes(i) ? 780 : 90)).toFixed(1) : 0,
      outMbps: up ? +(r() * (opts.busy && opts.busy.includes(i) ? 620 : 70)).toFixed(1) : 0,
      errs: state === 'warn' ? Math.floor(r() * 900 + 40) : 0,
      busy: !!(opts.busy && opts.busy.includes(i)),
    });
  }
  return out;
}
const S = {
  devices: [
    { id:'CORE-SW1-DC', role:'Core switch', model:'CloudEngine S6730-H', ip:'10.99.0.1', state:'up', cpu:31, mem:54, up:'214d 6h', sfp:6, sfpUp:5,
      ports:ports(24, 19, { busy:[1,2,3,4], desc:{1:'uplink to ONYX-SW2-NW', 2:'uplink to RUBY-SW4-APP', 3:'uplink to DC-SW2-HRP'} }) },
    { id:'ONYX-SW2-NW', role:'Distribution', model:'SGS-6341-24T4X', ip:'10.99.0.11', state:'up', cpu:22, mem:41, up:'97d 14h', sfp:4, sfpUp:2,
      ports:ports(24, 17, { warn:[11], busy:[1,2], desc:{1:'uplink to CORE-SW1-DC'} }) },
    { id:'RUBY-SW4-APP', role:'Access', model:'SGS-6341-24T4X', ip:'10.99.0.14', state:'warn', cpu:74, mem:68, up:'12d 3h', sfp:4, sfpUp:2,
      ports:ports(24, 21, { warn:[7,18], busy:[1], desc:{1:'uplink to CORE-SW1-DC', 7:'app-srv-02', 18:'app-srv-07'} }) },
    { id:'DC-SW2-HRP', role:'Access', model:'SGS-6341-24T4X', ip:'10.99.0.22', state:'up', cpu:18, mem:37, up:'156d 21h', sfp:4, sfpUp:1,
      ports:ports(24, 14, { desc:{1:'uplink to CORE-SW1-DC'} }) },
    { id:'EDGE-RTR1', role:'Edge router', model:'ISR 4331', ip:'10.99.0.254', state:'up', cpu:44, mem:61, up:'321d 2h', sfp:2, sfpUp:2,
      ports:ports(4, 3, { busy:[1], desc:{1:'WAN to ISP', 2:'LAN to CORE-SW1-DC'} }) },
    { id:'OPAL-SW5-FIN', role:'Access', model:'SGS-6341-24T4X', ip:'10.99.0.25', state:'up', cpu:15, mem:33, up:'88d 9h', sfp:4, sfpUp:1,
      ports:ports(24, 16, { desc:{1:'uplink to ONYX-SW2-NW'} }) },
    { id:'JADE-SW6-WH', role:'Access', model:'SGS-6341-24T4X', ip:'10.99.0.26', state:'down', cpu:0, mem:0, up:'—', sfp:4, sfpUp:0,
      ports:ports(24, 0, { down:[1] }) },
    { id:'WIFI-CTRL1', role:'WLAN controller', model:'AirWave 8', ip:'10.99.0.40', state:'up', cpu:38, mem:72, up:'63d 17h', sfp:2, sfpUp:1,
      ports:ports(8, 3, { busy:[1], desc:{1:'uplink to ONYX-SW2-NW'} }) },
  ],
  links: [
    { a:'EDGE-RTR1', b:'CORE-SW1-DC', kind:'rt', ap:'Gi0/1', bp:'Gi1/0/24' },
    { a:'CORE-SW1-DC', b:'ONYX-SW2-NW', kind:'lag', ap:'Eth-Trunk1', bp:'Eth-Trunk1' },
    { a:'CORE-SW1-DC', b:'RUBY-SW4-APP', kind:'', ap:'Gi1/0/2', bp:'Gi1/0/1' },
    { a:'CORE-SW1-DC', b:'DC-SW2-HRP', kind:'', ap:'Gi1/0/3', bp:'Gi1/0/1' },
    { a:'ONYX-SW2-NW', b:'OPAL-SW5-FIN', kind:'', ap:'Gi1/0/5', bp:'Gi1/0/1' },
    { a:'ONYX-SW2-NW', b:'JADE-SW6-WH', kind:'dn', ap:'Gi1/0/6', bp:'Gi1/0/1' },
    { a:'ONYX-SW2-NW', b:'WIFI-CTRL1', kind:'', ap:'Gi1/0/7', bp:'Gi1/0/1' },
  ],
  alerts: [
    { sev:'crit', t:'JADE-SW6-WH is not responding to SNMP', m:['Device down','4 polls missed','since 09:12'], acked:false },
    { sev:'warn', t:'RUBY-SW4-APP CPU above 70% for 15 minutes', m:['Now 74%','threshold 70%','since 09:31'], acked:false },
    { sev:'warn', t:'ONYX-SW2-NW Gi1/0/11 input errors rising', m:['412 errors/min','since 08:47'], acked:false },
    { sev:'warn', t:'RUBY-SW4-APP Gi1/0/7 CRC errors on app-srv-02', m:['186 errors/min','since 09:04'], acked:true },
    { sev:'info', t:'CORE-SW1-DC running config changed', m:['3 lines','by admin','08:20'], acked:true },
  ],
  events: [
    ['09:44:31','Poller','Poll cycle finished in 8.4s. 7 of 8 devices responded.','info'],
    ['09:31:12','Alert','CPU sustained fired for RUBY-SW4-APP.','warn'],
    ['09:29:40','Backup','Config change detected on RUBY-SW4-APP from syslog. Backup taken.','info'],
    ['09:15:03','Backup','Backup failed for JADE-SW6-WH: SSH connection timed out. Last good backup is from yesterday.','crit'],
    ['09:12:40','Alert','Device unreachable fired for JADE-SW6-WH.','crit'],
    ['09:12:38','Poller','JADE-SW6-WH missed poll 3 of 3.','warn'],
    ['08:47:05','Alert','Interface errors fired for ONYX-SW2-NW Gi1/0/11.','warn'],
    ['08:44:52','Backup','Config change detected on ONYX-SW2-NW from syslog. Backup taken.','info'],
    ['08:20:41','Backup','Config change detected on CORE-SW1-DC from syslog. Backup taken.','info'],
    ['08:02:19','User','nana signed in from 10.20.1.15.','info'],
    ['07:58:00','Discovery','Nightly re-scan finished. No new devices, 1 changed neighbour.','info'],
    ['02:00:09','Backup','Scheduled backup finished. 8 of 8 devices succeeded.','info'],
  ].map(([t, cat, text, level]) => ({ t, cat, text, level })),
  checks: [
    ['CORE-SW1-DC','PING','check_icmp','OK','OK - 10.99.0.1: rta 0.42ms, lost 0%','1/3','HARD','12s ago'],
    ['CORE-SW1-DC','SSH','check_ssh','OK','SSH OK - Huawei VRP (protocol 2.0)','1/3','HARD','48s ago'],
    ['CORE-SW1-DC','SNMP uptime','check_snmp','OK','SNMP OK - 214 days 6:12:03','1/3','HARD','31s ago'],
    ['ONYX-SW2-NW','PING','check_icmp','OK','OK - 10.99.0.11: rta 0.71ms, lost 0%','1/3','HARD','12s ago'],
    ['ONYX-SW2-NW','Gi1/0/11 input errors','check_snmp','WARNING','WARNING - ifInErrors 412/min (warn > 100)','3/3','HARD','40s ago'],
    ['RUBY-SW4-APP','PING','check_icmp','OK','OK - 10.99.0.14: rta 0.93ms, lost 0%','1/3','HARD','12s ago'],
    ['RUBY-SW4-APP','CPU load','check_snmp','WARNING','WARNING - CPU 74% (warn > 70)','2/3','SOFT','22s ago'],
    ['DC-SW2-HRP','PING','check_icmp','OK','OK - 10.99.0.22: rta 0.88ms, lost 0%','1/3','HARD','12s ago'],
    ['EDGE-RTR1','PING','check_icmp','OK','OK - 10.99.0.254: rta 1.10ms, lost 0%','1/3','HARD','12s ago'],
    ['EDGE-RTR1','BGP peer 203.0.113.1','check_snmp','OK','BGP OK - Established for 41 days','1/3','HARD','55s ago'],
    ['EDGE-RTR1','DNS lookup','check_dns','OK','DNS OK - 0.031 seconds response time','1/3','HARD','2m ago'],
    ['JADE-SW6-WH','PING','check_icmp','CRITICAL','CRITICAL - 10.99.0.26: Host unreachable, lost 100%','3/3','HARD','12s ago'],
    ['JADE-SW6-WH','SSH','check_ssh','UNKNOWN','UNKNOWN - Host is down, check suppressed','3/3','HARD','12s ago'],
    ['WIFI-CTRL1','PING','check_icmp','OK','OK - 10.99.0.40: rta 1.32ms, lost 0%','1/3','HARD','12s ago'],
    ['WIFI-CTRL1','Certificate expiry','check_http -C','WARNING','WARNING - Certificate expires in 21 day(s)','1/1','HARD','3m ago'],
  ].map(([host, svc, plugin, state, out, att, type, last]) => ({ host, svc, plugin, state, out, att, type, last })),
  targets: [
    { name:'CORE-SW1-DC', addr:'10.99.0.1', base:0.6, jit:0.15, loss:0, dev:'CORE-SW1-DC' },
    { name:'EDGE-RTR1', addr:'10.99.0.254', base:1.1, jit:0.3, loss:0, dev:'EDGE-RTR1' },
    { name:'Zimbra mail server', addr:'10.99.0.60', base:0.9, jit:0.2, loss:0 },
    { name:'ISP gateway', addr:'203.0.113.1', base:6.8, jit:1.6, loss:0.004, event:true },
    { name:'Cloudflare DNS', addr:'1.1.1.1', base:11.5, jit:3.2, loss:0.008, event:true },
    { name:'Google DNS', addr:'8.8.8.8', base:12.4, jit:2.8, loss:0.006 },
    { name:'JADE-SW6-WH', addr:'10.99.0.26', base:1, jit:0.2, loss:1, dev:'JADE-SW6-WH' },
  ],
  aaa: [
    ['09:42:10','ONYX-SW2-NW','nana','10.20.1.15','TACACS+','Accounting','Command: show interfaces status','Success',0],
    ['09:41:53','ONYX-SW2-NW','nana','10.20.1.15','TACACS+','Authorization','Exec shell, privilege 15','Success',0],
    ['09:41:52','ONYX-SW2-NW','nana','10.20.1.15','TACACS+','Authentication','Login over SSH','Success',0],
    ['09:38:20','RUBY-SW4-APP','admin','10.20.1.77','TACACS+','Authentication','Login over SSH','Failed',0],
    ['09:38:02','RUBY-SW4-APP','admin','10.20.1.77','TACACS+','Authentication','Login over SSH','Failed',0],
    ['09:37:41','RUBY-SW4-APP','admin','10.20.1.77','TACACS+','Authentication','Login over SSH','Failed',0],
    ['09:37:15','RUBY-SW4-APP','admin','10.20.1.77','TACACS+','Authentication','Login over SSH','Failed',0],
    ['09:36:58','RUBY-SW4-APP','admin','10.20.1.77','TACACS+','Authentication','Login over SSH','Failed',0],
    ['09:29:11','RUBY-SW4-APP','admin','10.20.1.15','TACACS+','Accounting','Command: transport input ssh telnet (line vty 0 4)','Success',1],
    ['09:05:40','CORE-SW1-DC','opsuser','10.20.1.31','TACACS+','Authorization','Command: reboot','Denied',0],
    ['08:44:30','ONYX-SW2-NW','admin','10.20.1.15','TACACS+','Accounting','Command: switchport trunk allowed vlan 10,20,99 (Gi1/0/1)','Success',1],
    ['08:21:07','CORE-SW1-DC','admin','10.20.1.15','TACACS+','Accounting','Command: vlan batch 40','Success',1],
    ['08:20:59','CORE-SW1-DC','admin','10.20.1.15','TACACS+','Accounting','Command: interface Vlan40, ip address 10.10.40.1 255.255.255.0','Success',1],
    ['08:20:41','CORE-SW1-DC','admin','10.20.1.15','TACACS+','Authentication','Login over SSH','Success',0],
    ['08:02:19','WIFI-CTRL1','nana','10.20.1.15','RADIUS','Authentication','Login over HTTPS','Success',0],
    ['07:12:44','DC-SW2-HRP','admin','console','local','Authentication','Login on console. TACACS+ server did not answer, local account used.','Success',0],
  ].map(([t, dev, user, src, method, kind, event, result, cfg]) => ({ t, dev, user, src, method, kind, event, result, cfg: !!cfg })),
};


/* ---- configuration text ---- */
function makeConfig(d) {
  const L = [], add = (...x) => L.push(...x), router = d.role.includes('router');
  add('!', 'version 15.2', 'service timestamps log datetime msec', '!', `hostname ${d.id}`, '!',
    'aaa new-model', 'aaa authentication login default group tacacs+ local', 'aaa authorization exec default group tacacs+ local',
    'aaa accounting commands 15 default start-stop group tacacs+', '!', 'username admin privilege 15 secret 9 ********', '!');
  if (!router) add('vlan 10', ' name Finance', 'vlan 20', ' name Engineering', 'vlan 30', ' name Guest-WiFi', 'vlan 99', ' name Management', '!');
  const shown = d.ports.filter(p => p.state === 'up' || p.state === 'warn').slice(0, router ? 3 : 6);
  shown.forEach(p => {
    const uplink = /uplink|WAN|LAN/.test(p.desc);
    add(`interface ${router ? 'GigabitEthernet0/' + p.n : 'GigabitEthernet1/0/' + p.n}`, ` description ${p.desc}`);
    if (router) add(` ip address ${p.n === 1 ? '203.0.113.2 255.255.255.252' : '10.0.0.1 255.255.255.252'}`);
    else if (uplink) add(' switchport mode trunk', ' switchport trunk allowed vlan 10,20,30,99');
    else add(' switchport mode access', ` switchport access vlan ${p.vlan || 10}`);
    add('!');
  });
  add('interface Vlan99', ` ip address ${d.ip} 255.255.255.0`, '!');
  add(router ? 'ip route 0.0.0.0 0.0.0.0 203.0.113.1' : 'ip default-gateway 10.99.0.1', '!',
    'snmp-server community ******** RO', 'snmp-server host 10.99.0.50 version 2c ********',
    'logging host 10.99.0.50', 'logging trap informational', 'ntp server 10.99.0.1', '!',
    'line vty 0 4', ' transport input ssh', '!', 'end');
  return L;
}
const DRIFT = {
  'CORE-SW1-DC': L => {
    L.splice(L.indexOf(' name Guest-WiFi') + 1, 0, 'vlan 40', ' name Cameras');
    L.splice(L.indexOf('ip default-gateway 10.99.0.1'), 0, 'interface Vlan40', ' ip address 10.10.40.1 255.255.255.0', '!');
  },
  'ONYX-SW2-NW': L => {
    const i = L.indexOf(' switchport trunk allowed vlan 10,20,30,99'); if (i >= 0) L[i] = ' switchport trunk allowed vlan 10,20,99';
    L.splice(L.indexOf('logging host 10.99.0.50') + 1, 0, 'logging host 10.99.0.60');
  },
  'RUBY-SW4-APP': L => {
    L[L.indexOf(' transport input ssh')] = ' transport input ssh telnet';
    L[L.indexOf('ntp server 10.99.0.1')] = 'ntp server 10.99.0.2';
  },
};
function initCfg(d) {
  const base = makeConfig(d), cur = base.slice();
  if (DRIFT[d.id]) DRIFT[d.id](cur);
  const b = base.join('\n'), c = cur.join('\n');
  const stamp = { 'CORE-SW1-DC': 'Today 08:20', 'ONYX-SW2-NW': 'Today 08:44', 'RUBY-SW4-APP': 'Today 09:29' }[d.id];
  const versions = stamp
    ? [{ label: stamp, note: 'Change detected from syslog', text: c }, { label: 'Sep 14 02:00', note: 'Scheduled', text: b }]
    : [{ label: 'Today 02:00', note: 'Scheduled', text: b }, { label: 'Yesterday 02:00', note: 'Scheduled', text: b }];
  const cfg = { baseline: b, versions, fail: null };
  if (d.id === 'JADE-SW6-WH') cfg.fail = 'SSH connection timed out at 09:15. Device is not responding.';
  return cfg;
}
S.devices.find(d=>d.id==='ONYX-SW2-NW').ports.find(p=>p.n===6).state='down'; S.devices.find(d=>d.id==='ONYX-SW2-NW').ports.find(p=>p.n===6).inMbps=0; S.devices.find(d=>d.id==='ONYX-SW2-NW').ports.find(p=>p.n===6).outMbps=0; S.devices.find(d=>d.id==='EDGE-RTR1').ports[0].desc='LAN to CORE-SW1-DC'; S.devices.find(d=>d.id==='EDGE-RTR1').ports[1].desc='WAN to ISP'; S.links.find(l=>l.a==='EDGE-RTR1'&&l.b==='CORE-SW1-DC').ap='Gi0/1';
S.cfg = {}; S.devices.forEach(d => { S.cfg[d.id] = initCfg(d); });

/* ---- diff ---- */
function diffLines(a, b) {
  const n = a.length, m = b.length, dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const ops = []; let i = 0, j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { ops.push({ t: '=', l: a[i], no: j + 1 }); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) { ops.push({ t: '-', l: a[i], no: i + 1 }); i++; }
    else { ops.push({ t: '+', l: b[j], no: j + 1 }); j++; }
  }
  while (i < n) { ops.push({ t: '-', l: a[i], no: i + 1 }); i++; }
  while (j < m) { ops.push({ t: '+', l: b[j], no: j + 1 }); j++; }
  return ops;
}
function driftInfo(id) {
  const c = S.cfg[id];
  if (!c || !c.versions.length) return { status: 'none', add: 0, del: 0, ops: [] };
  const ops = diffLines(c.baseline.split('\n'), c.versions[0].text.split('\n'));
  const add = ops.filter(o => o.t === '+').length, del = ops.filter(o => o.t === '-').length;
  const status = c.fail ? 'failed' : (add || del) ? 'drift' : 'sync';
  return { status, add, del, ops };
}
const cfgClass = t => t.startsWith('!') ? 'cm' : /^(interface|vlan|line|router|hostname)\b/.test(t) ? 'hd' : /\*{4,}/.test(t) ? 'sc' : '';
function lineEl(no, text, cls, sign) {
  const d = el('div', 'ln ' + (cls || ''));
  d.append(el('span', 'no', no == null ? '' : String(no)), el('span', 'sg', sign || ''), el('span', 'tx', text.length ? text : ' '));
  return d;
}
function diffView(ops) {
  const wrap = el('div', 'code diff'), keep = new Array(ops.length).fill(false);
  ops.forEach((o, i) => { if (o.t !== '=') for (let k = Math.max(0, i - 3); k <= Math.min(ops.length - 1, i + 3); k++) keep[k] = true; });
  const row = o => lineEl(o.no, o.l, o.t === '+' ? 'add' : o.t === '-' ? 'del' : cfgClass(o.l), o.t === '=' ? '' : o.t);
  let i = 0;
  while (i < ops.length) {
    if (keep[i]) { wrap.append(row(ops[i])); i++; continue; }
    const s = i; while (i < ops.length && !keep[i]) i++;
    const e = i, b = el('button', 'fold', `Show ${e - s} unchanged lines`); b.type = 'button';
    b.onclick = () => { const f = document.createDocumentFragment(); for (let k = s; k < e; k++) f.append(row(ops[k])); b.replaceWith(f); };
    wrap.append(b);
  }
  return wrap;
}

/* =====================================================================
   Navigation
   ===================================================================== */
const ic = {
  overview:'<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="11" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="11" width="7" height="7" rx="1.5"/><rect x="11" y="11" width="7" height="7" rx="1.5"/>',
  devices:'<rect x="2.5" y="4" width="15" height="5" rx="1.5"/><rect x="2.5" y="12" width="15" height="5" rx="1.5"/><path d="M5.5 6.5h.01M5.5 14.5h.01"/>',
  interfaces:'<rect x="2" y="5" width="16" height="10" rx="2"/><path d="M6 5V3M10 5V3M14 5V3M6 15v2M10 15v2M14 15v2M6 10h2M12 10h2"/>',
  topology:'<circle cx="10" cy="4" r="2.2"/><circle cx="4.5" cy="15.5" r="2.2"/><circle cx="15.5" cy="15.5" r="2.2"/><path d="M8.6 5.9 5.6 13.4M11.4 5.9l3 7.5M6.7 15.5h6.6"/>',
  latency:'<path d="M2 11h3l2-6 3 10 2-7 1.500 3H18"/>',
  checks:'<circle cx="10" cy="10" r="7"/><path d="m6.800 10.200 2.200 2.200 4.200-4.600"/>',
  alerts:'<path d="M10 2.800a5 5 0 0 0-5 5c0 4-1.600 5.400-1.600 5.400h13.200S15 11.800 15 7.800a5 5 0 0 0-5-5Z"/><path d="M8.400 16.200a1.900 1.900 0 0 0 3.200 0"/>',
  notifications:'<path d="M4.5 15.5 3 17h14l-1.5-1.5A2 2 0 0 1 15 14v-3.5a5 5 0 0 0-4-4.9V5a1 1 0 1 0-2 0v.6a5 5 0 0 0-4 4.9V14a2 2 0 0 1-.5 1.5Z"/><path d="M8 17a2 2 0 0 0 4 0"/>',
  backups:'<path d="M3 6h14v11H3Z"/><path d="M2 3h16v3H2ZM7 10h6M7 13h6"/>',
  configs:'<path d="M5 2.800h6.500L15 6.300V17H5Z"/><path d="M11.500 2.800v3.500H15M7.500 10h5M7.500 13h5"/>',
  drift:'<path d="M6 3v10"/><circle cx="6" cy="15" r="2"/><circle cx="14" cy="5" r="2"/><path d="M14 7v2a3 3 0 0 1-3 3H8"/>',
  aaa:'<path d="M10 2.800 16 5.200v4.500c0 3.400-2.300 6-6 7.500-3.700-1.500-6-4.100-6-7.500V5.200Z"/><path d="m7.500 10 1.800 1.800 3.200-3.400"/>',
  finder:'<path d="M3 5h14v10H3Z"/><circle cx="7" cy="10" r="2"/><path d="m9 10h5"/>',
  timeline:'<path d="M4 4v12M4 8h4M4 12h4M12 6h4M12 14h4"/>',
  compliance:'<path d="M5 3h10v14H5Z"/><path d="m7.5 7 1.5 1.5L12.5 5M7.5 12h5M7.5 14h3"/>',
  terminal:'<rect x="2.500" y="4" width="15" height="12" rx="2"/><path d="m6 8.500 2.500 2L6 12.500M10.500 12.500H14"/>',
};
const VIEWS = [
  { g:'Monitor', items:[
    { id:'overview', label:'Overview', sub:'Every device and port at a glance' },
    { id:'devices', label:'Devices', sub:'Add, remove and inspect monitored devices' },
    { id:'interfaces', label:'Interface Monitoring', sub:'Live interface status, traffic utilisation and historical statistics' },
    { id:'topology', label:'Topology', sub:'Built from LLDP neighbour tables' },
    { id:'latency', label:'Latency', sub:'Round-trip time and packet loss, with the spread of every round' },
    { id:'checks', label:'Service checks', sub:'Nagios-compatible plugins with soft and hard states' },
    { id:'alerts', label:'Alerts', sub:'Rules evaluated after each poll, and the alerts they raise' },
    { id:'notifications', label:'Notifications', sub:'How confirmed alerts reach the NOC — email, Teams, Slack, webhooks' } ] },
  { g:'Configuration', items:[
    { id:'backups', label:'Backups', sub:'Backup health, history and monthly success calendar' },
    { id:'configs', label:'Configurations', sub:'Backed-up running configurations and their history' },
    { id:'drift', label:'Config drift', sub:'What changed since the approved baseline' } ] },
  { g:'Logs', items:[
    { id:'aaa', label:'AAA', sub:'Who logged in, what they ran, what was refused' } ] },
  { g:'Investigate', items:[
    { id:'finder', label:'MAC / IP finder', sub:'Locate an endpoint through MAC, ARP and switch-port data' },
    { id:'timeline', label:'Incident timeline', sub:'Correlate alerts, syslog, AAA and configuration changes' },
    { id:'compliance', label:'Compliance', sub:'Check device configuration against policy controls' } ] },
  { g:'Access', items:[
    { id:'terminal', label:'Terminal', sub:'SSH to a device from the browser. Sessions are recorded.' } ] },
];
const ALL = VIEWS.flatMap(g => g.items);
let active = 'overview', selDevice = null;
const RENDER = {};
function routeHash(id, deviceId){ return deviceId ? `#/devices/${encodeURIComponent(deviceId)}` : `#/${id}`; }
function nav(id, deviceId, writeHash=true) {
  active = deviceId ? 'device' : id;
  if (writeHash) history.pushState({id,deviceId}, '', routeHash(id, deviceId));
  document.querySelectorAll('.view').forEach(v => { v.hidden = true; });
  [...$('nav').querySelectorAll('button')].forEach(b => b.removeAttribute('aria-current'));
  if (deviceId) {
    renderDevice(deviceId); $('view-device').hidden = false;
    $('nav').querySelector('[data-id="devices"]').setAttribute('aria-current', 'page');
    document.title = `${deviceId} — ARCH Monitoring Station`;
  } else {
    (RENDER[id] || (() => {}))();
    const view = $('view-' + id); if (view) view.hidden = false;
    const v = ALL.find(v => v.id === id);
    $('v-title').textContent = v ? v.label : id; $('v-sub').textContent = v ? v.sub : '';
    const b = $('nav').querySelector(`[data-id="${id}"]`); if (b) b.setAttribute('aria-current', 'page');
    document.title = `${v ? v.label : id} — ARCH Monitoring Station`;
  }
  const visible = document.querySelector('.view:not([hidden])'); if (visible) visible.scrollTop = 0;
  updateBadges();
  requestAnimationFrame(() => document.querySelector('.view:not([hidden]) input, .view:not([hidden]) button')?.focus({preventScroll:true}));
}
function applyHash(){
  const raw=location.hash.replace(/^#\/?/,'');
  const parts=raw.split('/').map(decodeURIComponent);
  if(parts[0]==='devices' && parts[1]) return nav('devices', parts[1], false);
  const id=parts[0] || 'overview';
  nav(ALL.some(v=>v.id===id)?id:'overview', null, false);
}
window.addEventListener('popstate', applyHash);
window.addEventListener('hashchange', applyHash);

VIEWS.forEach(grp => {
  $('nav').append(el('div', 'grp', grp.g));
  grp.items.forEach(v => {
    const b = el('button'); b.type = 'button'; b.dataset.id = v.id;
    b.innerHTML = `<svg viewBox="0 0 20 20" aria-hidden="true">${ic[v.id]}</svg>`;
    b.append(el('span', null, v.label), el('span', 'count', ''));
    b.onclick = () => nav(v.id); $('nav').append(b);
  });
});
function badge(id, text, cls) { const c = $('nav').querySelector(`[data-id="${id}"] .count`); c.textContent = text; c.className = 'count ' + (cls || ''); }
const drifted = () => S.devices.filter(d => driftInfo(d.id).status === 'drift');
function updateBadges() {
  const unack = S.alerts.filter(a => !a.acked).length, probs = S.checks.filter(c => c.state !== 'OK').length;
  badge('devices', String(S.devices.length)); badge('alerts', unack ? String(unack) : '', 'hot');
  badge('checks', probs ? String(probs) : '', S.checks.some(c => c.state === 'CRITICAL') ? 'hot' : 'amber');
  badge('drift', drifted().length ? String(drifted().length) : '', 'amber');
  const down = S.devices.filter(d => d.state === 'down').length;
  $('p-ok').textContent = `${S.devices.length - down} / ${S.devices.length}`;
}
function logEvent(cat, text, level = 'info') {
  S.events.unshift({ t: nowStr(), cat, text, level });
}
const rerender = () => { if (active !== 'device') (RENDER[active] || (() => {}))(); updateBadges(); };

/* =====================================================================
   Overview
   ===================================================================== */
const portsUp = d => d.ports.filter(p => p.state === 'up' || p.state === 'warn').length;
const deviceSite = d => d.site || (d.id.includes('DC') ? 'Data Center' : d.id.includes('WH') ? 'Warehouse' : d.id.includes('FIN') ? 'Finance' : d.id.includes('APP') ? 'Applications' : 'Head Office');
function bank(list, cls) {
  const b = el('div', 'bank ' + (cls || ''));
  list.forEach(p => {
    const i = el('i', p.state + (p.busy ? ' busy' : ''));
    i.title = `${p.name}${p.desc ? ': ' + p.desc : ''}. ${p.state === 'idle' ? 'No link' : p.state === 'down' ? 'Down' : Math.round(p.inMbps) + ' Mbps in'}`;
    b.append(i);
  });
  return b;
}
function renderWall(filter) {
  const q=(filter||'').toLowerCase();
  const list = S.devices.filter(d => !q || [d.id,d.role,d.model,d.ip,deviceSite(d)].some(x=>String(x).toLowerCase().includes(q)));
  list.sort((a,b)=>({down:0,warn:1,pending:2,up:3}[a.state]-({down:0,warn:1,pending:2,up:3}[b.state]) || a.id.localeCompare(b.id)));
  if (!list.length) { put($('wall'), el('p', 'empty', S.devices.length ? 'No device matches that. Try a hostname, IP, model or site.' : 'No devices yet. Add one from the Devices page.')); return; }
  const groups={}; list.forEach(d=>(groups[deviceSite(d)]??=[]).push(d));
  const out=[]; Object.keys(groups).sort().forEach(site=>{ const sh=el('div','sitehead'); sh.append(el('h3',null,site),el('span','note',`${groups[site].length} device${groups[site].length===1?'':'s'}`)); out.push(sh,...groups[site].map(d => {
    const card = el('article', 'dev' + (d.state === 'down' ? ' is-down' : d.state === 'warn' ? ' is-warn' : d.state === 'pending' ? ' is-pending' : ''));
    card.tabIndex=0; card.setAttribute('role','button'); card.setAttribute('aria-label',`${d.id}, ${d.state}`); card.onclick = () => nav('devices', d.id); card.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();card.click();}};
    const h = el('header'); h.append(el('span', 'dot'), el('h3', null, d.id), el('span', 'model', d.model));
    card.append(h, el('div', 'meta', `${d.role}, ${d.ip}`));
    const pp = el('div', 'panelports');
    if (d.interfacesAvailable === true) {
      // The known 28-port switches use ports 25–28 as 10G uplinks.
      // Use reported speed when available; retain the known uplink
      // position for down ports whose SNMP speed is reported as zero.
      const highSpeed = d.ports.filter(p =>
        p.speedBps >= 10000000000 || p.interfaceIndex >= 25
      );
      const standard = d.ports.filter(p => !highSpeed.includes(p));

      const standardWrap = el('div', 'bankwrap');
      standardWrap.append(
        bank(standard),
        el('span', null, `Standard ports (1–24) · ${standard.length}`)
      );

      const highWrap = el('div', 'bankwrap');
      highWrap.append(
        bank(highSpeed, 'high-speed'),
        el('span', null, `10G uplinks (25–28) · ${highSpeed.length}`)
      );

      pp.append(standardWrap, highWrap);
    } else {
      const w1 = el('div', 'bankwrap');
      w1.append(
        bank(d.ports),
        el('span', null, `${d.ports.length}× 1G copper`)
      );
      pp.append(w1);

      const sfp = Array.from({ length: d.sfp }, (_, i) => ({
        state: i < d.sfpUp ? 'up' : 'idle',
        busy: i < 2 && d.sfpUp > 0,
        name: `Xg0/${i + 1}`,
        desc: 'uplink',
        inMbps: 2100
      }));

      const w2 = el('div', 'bankwrap');
      w2.append(bank(sfp, 'sfp'), el('span', null, `${d.sfp}× SFP+`));
      pp.append(w2);
    }

    card.append(pp);
    const f = el('footer'), add = (l, v) => { const s = el('span', null, l + ' '); s.append(el('b', null, v)); f.append(s); };
    add('Status', d.state === 'pending'
      ? 'Health unknown'
      : d.state === 'down' ? 'Not responding'
      : d.state === 'warn' ? 'Warning' : 'Reachable');
    add('Ports up', d.interfacesAvailable
      ? `${portsUp(d)}/${d.ports.length}` : '—');
    
    add('Uptime', d.up || '—');
    card.append(f); return card;
  })); });
  put($('wall'), out);
}
RENDER.overview = () => {
  const responding = S.devices.filter(d => d.state === 'up' || d.state === 'warn').length;
  const down = S.devices.filter(d => d.state === 'down').length, dr = drifted().length;
  const totalUp = S.devices.filter(d => d.interfacesAvailable).reduce((s, d) => s + portsUp(d), 0);
  const total = S.devices.filter(d => d.interfacesAvailable).reduce((s, d) => s + d.ports.length, 0);
  const errPorts = S.devices.reduce((s, d) => s + d.ports.filter(p => p.state === 'warn').length, 0);
  const unack = S.alerts.filter(a => !a.acked).length, crit = S.checks.filter(c => c.state === 'CRITICAL').length;
  const tiles = [
    ['Devices responding', `${responding} / ${S.devices.length}`, down ? 'bad' : responding === S.devices.length ? 'ok' : '', 'devices'],
    ['Ports with a link', `${totalUp} / ${total}`, '', 'devices'],
    ['Ports with errors', String(errPorts), errPorts ? 'warn' : '', 'interfaces'],
    ['Devices drifted from baseline', String(dr), dr ? 'warn' : 'ok', 'drift'],
    ['Critical checks', String(crit), crit ? 'bad' : 'ok', 'checks'],
    ['Alerts needing action', String(unack), unack ? 'bad' : 'ok', 'alerts'],
  ];
  put($('stats'), tiles.map(([l, n, cls, to]) => { const s = el('button', 'stat ' + cls); s.type = 'button'; s.onclick = () => nav(to); s.append(el('div', 'n mono', n), el('div', 'l', l)); return s; }));
  renderWall($('q').value.trim().toLowerCase());
};

/* =====================================================================
   Devices: add and remove
   ===================================================================== */
RENDER.devices = () => {
  const v = $('view-devices');

  // Health overview: uses stored health records and actual scheduler state.
  const enabledDevices = S.devices.filter(d => d.enabled);
  const onlineCount = enabledDevices.filter(d => d.state === 'up').length;
  const offlineCount = enabledDevices.filter(d => d.state === 'down').length;
  const awaitingCount = enabledDevices.filter(d => !d.healthCollectedAt).length;

  const formatHealthTime = value => {
    if (!value) return '—';
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString();
  };

  const latestCollection = enabledDevices
    .map(d => d.healthCollectedAt)
    .filter(Boolean)
    .sort((a, b) => new Date(b) - new Date(a))[0] || null;

  const scheduler = S.healthMonitoring || {};
  const healthHeading = el('h2', null, 'Health monitoring overview');
  healthHeading.style.margin = '0 0 12px';

  const healthStats = el('div', 'stats');
  [
    ['Enabled devices', enabledDevices.length, ''],
    ['Online', onlineCount, onlineCount ? 'ok' : ''],
    ['Offline', offlineCount, offlineCount ? 'bad' : ''],
    ['Awaiting first check', awaitingCount, awaitingCount ? 'warn' : '']
  ].forEach(([label, value, cls]) => {
    const tile = el('div', 'stat ' + cls);
    tile.append(
      el('div', 'n mono', String(value)),
      el('div', 'l', label)
    );
    healthStats.append(tile);
  });

  const healthDetails = el('div', 'toolbar');
  healthDetails.style.margin = '0 0 20px';
  healthDetails.append(
    el('span', 'note', `Last collection: ${formatHealthTime(latestCollection)}`),
    el('span', 'note', `Polling interval: ${
      scheduler.interval_minutes != null
        ? scheduler.interval_minutes + ' minutes'
        : 'Unavailable'
    }`),
    el('span', 'note', `Scheduler: ${
      scheduler.running && scheduler.enabled
        ? 'Running'
        : scheduler.enabled
          ? 'Stopped'
          : 'Unavailable'
    }`),
    el('span', 'note', `Next run: ${formatHealthTime(scheduler.next_run_time)}`)
  );

  const tb = el('div', 'toolbar');
  tb.append(el('span', 'note', `${S.devices.length} monitored`), el('span', 'grow'), btn('Add device', 'primary', openAdd));
  const card = el('div', 'card scroll');
  const t = el('table');
  t.innerHTML = '<thead><tr><th>Device</th><th>Role</th><th>Platform</th><th>Device OS</th><th>Location</th><th class="num">Address</th><th>State</th><th class="num">Ports up</th><th class="num">Uptime</th><th></th></tr></thead>';
  const tbd = el('tbody');
  S.devices.forEach(d => {
    const tr = el('tr', 'clickable'); tr.onclick = () => nav('devices', d.id);
    const nm = el('td'); nm.append(el('span', 'name', d.id));
    const st = el('td'); st.append(el('span', 'pill ' + (d.state === 'down' ? 'down' : d.state === 'warn' ? 'warn' : d.state === 'pending' ? '' : 'up'),
      d.state === 'down' ? 'Not responding' : d.state === 'warn' ? 'Warning' : d.state === 'pending' ? 'Health unknown' : 'Reachable'));
    const act = el('td', 'num');
    act.style.whiteSpace = 'nowrap';
    const edit = btn('Edit', 'ghost sm', e => { e.stopPropagation(); openEdit(d.id); });
    const rm = btn('Remove', 'ghost sm danger', e => { e.stopPropagation(); openRemove(d.id); });
    rm.style.marginLeft = '8px';
    act.append(edit, rm);
    tr.append(nm,
      el('td', null, d.role),
      el('td', null, d.platform || d.model || '—'),
      el('td', null, d.deviceOs || '—'),
      el('td', null, d.location || d.site || '—'),
      el('td', 'num', d.ip),
      st,
      el('td', 'num', d.interfacesAvailable ? `${portsUp(d)}/${d.ports.length}` : '—'),
      el('td', 'num', d.up || '—'),
      act);
    tbd.append(tr);
  });
  t.append(tbd); card.append(t);
  put(
    v,
    healthHeading,
    healthStats,
    healthDetails,
    tb,
    S.devices.length ? card : el('p', 'empty', 'No devices yet. Add one to start polling.')
  );
};
function sparkline(seed) {
  const r = rnd(seed), pts = []; let v = 340;
  for (let i = 0; i < 72; i++) { v = Math.max(40, Math.min(820, v + (r() - .48) * 130)); pts.push(v); }
  const W = 1000, H = 96, max = 900, x = i => i / (pts.length - 1) * W, y = q => H - (q / max) * (H - 10) - 4;
  const line = pts.map((q, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(q).toFixed(1)}`).join(' ');
  const s = svg('svg', { class: 'spark', viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', 'aria-hidden': 'true' });
  [0.25, 0.5, 0.75].forEach(f => s.append(svg('line', { class: 'grid', x1: 0, x2: W, y1: H * f, y2: H * f })));
  s.append(svg('path', { class: 'fill', d: `${line} L${W} ${H} L0 ${H} Z` }), svg('path', { class: 'stroke', d: line }));
  return s;
}
function renderDevice(id) {
  const d = S.devices.find(x => x.id === id); if (!d) return nav('devices');
  const v = $('view-device');
  $('v-title').textContent = d.id; $('v-sub').textContent = `${d.role}, ${d.platform || d.model || '—'}, ${d.ip}`;
  const back = btn('← Back to devices', 'back', () => nav('devices'));
  const head = el('div', 'devhead'), left = el('div');
  left.append(el('h2', null, d.id), el('div', 'sub', `${d.platform || d.model || '—'}, ${d.deviceOs || '—'}, ${d.location || '—'}, ${d.ip}, uptime ${d.up || '—'}`));
  const kpis = el('div', 'kpis');
  [['Ports up', d.interfacesAvailable ? `${portsUp(d)}/${d.ports.length}` : '—'],
   ['Neighbours', String(S.links.filter(l => l.a === d.id || l.b === d.id).length)]].forEach(([l, n]) => { const k = el('div', 'kpi'); k.append(el('div', 'n mono', n), el('div', 'l', l)); kpis.append(k); });
  const acts = el('div', 'toolbar'); acts.style.margin = '0';
  acts.append(btn('Open terminal', 'ghost', () => { nav('terminal'); openSession(d.id); }), btn('View configuration', 'ghost', () => { cfgSel = d.id; nav('configs'); }), btn('Remove', 'ghost danger', () => openRemove(d.id)));
  head.append(left, kpis);
  const graph = el('div', 'card'); graph.append(el('h2', null, 'Uplink throughput, last 6 hours'));
  const gw = el('div'); gw.style.padding = '14px 16px 4px';
  const peak = d.state === 'down' ? 0 : Math.max(0,...d.ports.map(p=>p.inMbps||0));
  const hasRealTrafficHistory = d.trafficHistoryAvailable === true;
  gw.append(d.state === 'down'
    ? el('p', 'empty', 'No current telemetry — device is not responding.')
    : hasRealTrafficHistory
      ? sparkline(hash(d.id))
      : el('p', 'empty', 'Historical throughput data is not available yet.'));
  const lg = el('div', 'legend');
  lg.append(el('span', null, 'Inbound, Mbps'),
    el('span', null, hasRealTrafficHistory ? `Peak ${Math.round(peak)} Mbps` : 'No historical data'));
  graph.append(gw, lg);
  const table = el('div', 'card scroll'); table.style.marginTop = '18px'; table.append(el('h2', null, 'Ports'));
  const t = el('table');
  t.innerHTML = '<thead><tr><th>Port</th><th>Description</th><th>State</th><th class="num">VLAN</th><th class="num">In</th><th class="num">Out</th><th class="num">Errors</th></tr></thead>';
  const tb = el('tbody');
  d.ports.forEach(p => {
    const tr = el('tr'), nm = el('td'); nm.append(el('span', 'name', p.name));
    const st = el('td'); st.append(el('span', 'pill ' + (p.state === 'idle' ? '' : p.state), p.state === 'idle' ? 'No link' : p.state === 'down' ? 'Down' : p.state === 'warn' ? 'Errors' : 'Up'));
    const errs = el('td', 'num', p.errs ? p.errs.toLocaleString() + '/min' : '—'); if (p.errs) errs.style.color = 'var(--warn)';
    tr.append(nm, el('td', null, p.desc || '—'), st, el('td', 'num', String(p.vlan || '—')), el('td', 'num', p.inMbps ? p.inMbps + ' Mbps' : '—'), el('td', 'num', p.outMbps ? p.outMbps + ' Mbps' : '—'), errs);
    tb.append(tr);
  });
  t.append(tb); table.append(t);
  put(v, back, head, acts, el('div', null), graph, table);
  acts.style.marginBottom = '18px';
}

/* ---- add and edit device dialog ---- */
const dlgAdd = $('dlg-add'), dlgRm = $('dlg-rm'), dlgChk = $('dlg-chk');
let editingDeviceId = null;

function openAdd() {
  editingDeviceId = null;
  dlgAdd.dataset.mode = 'add';
  delete dlgAdd.dataset.deviceId;

  ['a-host', 'a-ip', 'a-comm', 'a-v3', 'a-v3-key', 'a-v3-privkey', 'a-user', 'a-pass', 'a-enable', 'a-site'].forEach(i => { if($(i)) $(i).value = ''; });
  $('a-role').value = 'Access';
  $('a-host').readOnly = false;
  $('a-edit-note').hidden = true;
  $('add-h').textContent = 'Add a device';
  $('a-save').textContent = 'Add device';
  $('a-result').hidden = true;
  $('a-snmp').value = '2c';
  $('a-drv').value = 'Detect automatically';
  $('a-poll').value = '1 minute';
  syncSnmp();
  dlgAdd.showModal();
  $('a-host').focus();
}

function openEdit(id) {
  const d = S.devices.find(device => device.id === id);
  if (!d) return toast(`Could not find device ${id}.`);

  editingDeviceId = id;
  dlgAdd.dataset.mode = 'edit';
  dlgAdd.dataset.deviceId = id;

  $('a-host').value = d.id;
  $('a-host').readOnly = true;
  $('a-ip').value = d.ip || '';
  $('a-role').value = d.role || 'Access';
  $('a-site').value = d.site || '';
  $('a-poll').value = d.poll_interval || '1 minute';
  $('a-user').value = d.ssh_user || '';

  const isPlanet = /PLANET/i.test(d.model || '') || d.id === 'CH-RCR-SW';
  const driverLabels = {
    autodetect: 'Detect automatically',
    cisco_ios: isPlanet ? 'PLANET managed switch' : 'Cisco IOS / IOS-XE',
    huawei: 'Huawei VRP',
    snmp_only: 'Generic SNMP only'
  };
  $('a-drv').value = driverLabels[d.driver] || 'Detect automatically';

  $('a-snmp').value = d.snmp_version || '2c';

  // Never populate saved secrets into the browser form.
  ['a-comm', 'a-v3', 'a-v3-key', 'a-v3-privkey', 'a-pass', 'a-enable'].forEach(i => {
    $(i).value = '';
  });

  $('a-edit-note').hidden = false;
  $('add-h').textContent = `Edit device: ${id}`;
  $('a-save').textContent = 'Save changes';
  $('a-result').hidden = true;

  syncSnmp();
  dlgAdd.showModal();
}
function syncSnmp() { const v3 = $('a-snmp').value === '3'; $('f-comm').hidden = v3; $('f-v3').hidden = !v3; $('v3-extra').hidden = !v3; $('f-v3-key').hidden=!v3; $('f-v3-privkey').hidden=!v3; }
function selectedDriver(){ return $('a-drv').value; }
function selectedPoll(){ return $('a-poll').value; }
$('a-snmp').onchange = syncSnmp;
function showResult(ok, lines) {
  const r = $('a-result'); r.hidden = false; r.className = 'result ' + (ok ? 'ok' : 'bad');
  put(r, lines.map(l => el('div', null, l)));
}
const validIp = s => /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/.test(s);
function validateAdd() {
  const host = $('a-host').value.trim(), ip = $('a-ip').value.trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{1,62}$/.test(host)) return showResult(false, ['Enter a hostname using letters, numbers, dots or hyphens.']), null;
  if (!validIp(ip)) return showResult(false, ['Enter a valid IPv4 address, for example 10.99.0.31.']), null;
  const dup = S.devices.find(d =>
    d.id !== editingDeviceId &&
    (d.ip === ip || d.id.toLowerCase() === host.toLowerCase())
  );
  if (dup) return showResult(false, [`${dup.id} (${dup.ip}) is already monitored.`]), null;
  return { host, ip };
}
$('a-test').onclick = () => {
  const v = validateAdd(); if (!v) return;
  showResult(true, ['Testing…']);
  setTimeout(() => {
    const oct=Number(v.ip.split('.').at(-1));
    if(oct===254) return showResult(false,['Device unreachable: connection timed out.','Check routing, ACLs and management reachability.']);
    if($('a-snmp').value==='2c' && !$('a-comm').value.trim()) return showResult(false,['SNMP failed: no community string was supplied.']);
    if($('a-snmp').value==='3' && (!$('a-v3').value.trim() || !$('a-v3-key').value || ($('a-v3-sec').value==='authPriv' && !$('a-v3-privkey').value))) return showResult(false,['SNMPv3 failed: complete the selected security credentials.']);
    if(!$('a-user').value.trim() || !$('a-pass').value) return showResult(false,['SSH refused: device login credentials are incomplete.']);
    const drv = selectedDriver()==='Detect automatically' ? ['Cisco IOS-XE 17.6', 'Huawei VRP 8.2', 'PLANET managed switch firmware 2.4'][hash(v.ip) % 3] : selectedDriver();
    showResult(true, [`Reachable. Round-trip 1.8 ms.`, `SNMP answered: ${drv}, 24 interfaces.`, `LLDP: 2 neighbours found.`, `SSH login accepted. Poll interval: ${selectedPoll()}.`]);
  }, 500);
};
$('a-cancel').onclick = () => dlgAdd.close();
$('a-save').onclick = () => {
  const v = validateAdd(); if (!v) return;
  const d = { id: v.host, role: selectedDriver().includes('router') ? 'Edge router' : 'Access', model: 'Discovering…', ip: v.ip, state: 'pending', driver:selectedDriver(), pollInterval:selectedPoll(), site:'Head Office', cpu: 0, mem: 0, up: '—', sfp: 4, sfpUp: 0, ports: ports(24, 0) };
  S.devices.push(d); dlgAdd.close(); logEvent('User', `nana added ${d.id} (${d.ip}).`); toast(`${d.id} added. Discovering interfaces and neighbours…`);
  rerender();
  setTimeout(() => {
    if (!S.devices.includes(d)) return;
    const r = rnd(hash(d.id)), up = 6 + Math.floor(r() * 10);
    Object.assign(d, { state: 'up', model: 'SGS-6341-24T4X', cpu: 12 + Math.floor(r() * 20), mem: 30 + Math.floor(r() * 20), up: '0d 0h', sfpUp: 1, ports: ports(24, up, { desc: { 1: 'uplink' } }) });
    S.cfg[d.id] = initCfg(d); S.cfg[d.id].versions[0].label = 'Just now'; S.cfg[d.id].versions[0].note = 'First backup'; S.cfg[d.id].versions.length = 1;
    S.targets.push({ name: d.id, addr: d.ip, base: 0.9, jit: 0.2, loss: 0, dev: d.id });
    S.checks.push({ host: d.id, svc: 'PING', plugin: 'check_icmp', state: 'OK', out: `OK - ${d.ip}: rta 0.95ms, lost 0%`, att: '1/3', type: 'HARD', last: 'just now' });
    logEvent('Discovery', `${d.id}: found ${up} active interfaces. First configuration backup stored. No LLDP neighbours yet.`);
    rerender();
  }, 2600);
};
function openRemove(id) {
  dlgRm.dataset.id = id; $('rm-hist').checked = false;
  $('rm-p').textContent = `${id} stops being polled. Its terminal access and service checks are switched off.`;
  dlgRm.showModal();
}
$('rm-cancel').onclick = () => dlgRm.close();
$('rm-ok').onclick = () => {
  const id = dlgRm.dataset.id, hist = $('rm-hist').checked;
  S.devices = S.devices.filter(d => d.id !== id); S.links = S.links.filter(l => l.a !== id && l.b !== id);
  S.checks = S.checks.filter(c => c.host !== id); S.targets = S.targets.filter(t => t.dev !== id);
  S.sessions = S.sessions.filter(s => s.dev !== id);
  if (hist) { delete S.cfg[id]; }
  dlgRm.close(); logEvent('User', `nana removed ${id}${hist ? ' and deleted its history' : '. History kept for 90 days'}.`, 'warn');
  toast(`${id} removed.`); if (active === 'device') nav('devices'); else rerender();
};

/* =====================================================================
   Topology
   ===================================================================== */
const TOPO_SITES = [
  {id:'switchback',name:'SWITCHBACK',type:'Location',subnet:'10.10.10.0/24',router:'SWB-RTR1',firewall:'SWB-FW1',dist:['SWB-DIST1','SWB-DIST2'],access:['SWB-ACC1','SWB-ACC2','SWB-ACC3','SWB-ACC4']},
  {id:'captainhooks',name:'CAPTAINHOOKS',type:'Location',subnet:'10.20.10.0/24',router:'CPH-RTR1',firewall:'CPH-FW1',dist:['CPH-DIST1','CPH-DIST2'],access:['CPH-ACC1','CPH-ACC2','CPH-ACC3','CPH-ACC4']},
  {id:'sage',name:'SAGE',type:'Location',subnet:'10.30.10.0/24',router:'SAG-RTR1',firewall:'SAG-FW1',dist:['SAG-DIST1','SAG-DIST2'],access:['SAG-ACC1','SAG-ACC2','SAG-ACC3','SAG-ACC4']},
  {id:'newgas',name:'NEWGAS',type:'Location',subnet:'10.40.10.0/24',router:'NGS-RTR1',firewall:'NGS-FW1',dist:['NGS-DIST1','NGS-DIST2'],access:['NGS-ACC1','NGS-ACC2','NGS-ACC3','NGS-ACC4']},
  {id:'arch-cloud',name:'ARCH CLOUD',type:'Data Center',subnet:'10.100.0.0/16',spines:['AC-SPINE1','AC-SPINE2'],leafs:['AC-LEAF1','AC-LEAF2','AC-LEAF3'],servers:['AC-APP01','AC-APP02','AC-APP03','AC-DB01','AC-DB02','AC-DB03','AC-WEB01','AC-WEB02','AC-WEB03']},
  {id:'storage',name:'STORAGE',type:'Data Center',subnet:'10.110.0.0/16',spines:['ST-SPINE1','ST-SPINE2'],leafs:['ST-LEAF1','ST-LEAF2','ST-LEAF3'],servers:['ST-SRV01','ST-SRV02','ST-SRV03','ST-SRV04','ST-SRV05','ST-SRV06','ST-SRV07','ST-SRV08','ST-SRV09']}
];
let topoSiteId = 'switchback';
const topoSite = () => TOPO_SITES.find(x=>x.id===topoSiteId) || TOPO_SITES[0];
function topoState(name, site){
  const r=rnd(hash(`${site.id}:${name}`))();
  if(r<0.055) return 'down';
  if(r<0.13) return 'warn';
  return 'up';
}
function topoNodes(site){
  const out=[];
  if(site.type==='Location'){
    out.push({id:site.router,role:'Router',kind:'router',x:550,y:55,state:topoState(site.router,site)});
    out.push({id:site.firewall,role:'Firewall',kind:'firewall',x:550,y:145,state:topoState(site.firewall,site)});
    site.dist.forEach((id,i)=>out.push({id,role:'Distribution',kind:'dist',x:i?700:400,y:255,state:topoState(id,site)}));
    site.access.forEach((id,i)=>out.push({id,role:'Access',kind:'access',x:190+i*240,y:430,state:topoState(id,site)}));
  } else {
    site.spines.forEach((id,i)=>out.push({id,role:'Spine',kind:'spine',x:i?720:380,y:120,state:topoState(id,site)}));
    site.leafs.forEach((id,i)=>out.push({id,role:'Leaf',kind:'leaf',x:210+i*340,y:320,state:topoState(id,site)}));
    site.leafs.forEach((leaf,li)=>site.servers.slice(li*3,li*3+3).forEach((id,si)=>out.push({id,role:'Server',kind:'server',x:115+li*340+si*95,y:545,state:topoState(id,site)})));
  }
  return out;
}
function topoLinks(site,nodes){
  const by=Object.fromEntries(nodes.map(n=>[n.id,n])); const out=[];
  const add=(a,b,kind='trunk',ap='uplink',bp='uplink')=>out.push({a,b,kind,ap,bp});
  if(site.type==='Location'){
    add(site.router,site.firewall,'rt','Gi0/1','WAN/OUT');
    site.dist.forEach((d,i)=>add(site.firewall,d,'trunk',`Gi0/${i+2}`,'Gi1/0/48'));
    site.access.forEach((a,i)=>{ const d=site.dist[i%2]; add(d,a,'lag',`Po${i+1}`,'Po1'); add(site.dist[(i+1)%2],a,'trunk',`Gi1/0/${i+10}`,'Gi1/0/47'); });
  } else {
    site.leafs.forEach((leaf,i)=>site.spines.forEach((spine,j)=>add(spine,leaf,'lag',`Eth1/0/${i+1+j*10}`,`Eth1/0/${j+1}`)));
    site.leafs.forEach((leaf,li)=>site.servers.slice(li*3,li*3+3).forEach((srv,si)=>add(leaf,srv,'trunk',`Eth1/0/${si+20}`,'eth0')));
  }
  return out.filter(l=>by[l.a]&&by[l.b]);
}
function topoSvgIcon(kind,cx,cy,state){
  const g=svg('g',{});
  const color=state==='down'?'var(--down)':state==='warn'?'var(--warn)':'var(--accent)';
  let body;
  if(kind==='router') body=svg('ellipse',{cx,cy,rx:34,ry:21,fill:'var(--panel-2)',stroke:color,'stroke-width':2});
  else if(kind==='firewall') body=svg('rect',{x:cx-35,y:cy-22,width:70,height:44,rx:6,fill:'var(--panel-2)',stroke:color,'stroke-width':2});
  else if(kind==='server') body=svg('rect',{x:cx-30,y:cy-20,width:60,height:40,rx:5,class:'server-box',stroke:color,'stroke-width':2});
  else body=svg('rect',{x:cx-43,y:cy-22,width:86,height:44,rx:7,fill:'var(--panel-2)',stroke:color,'stroke-width':2});
  g.append(body);
  const glyph=svg('text',{x:cx,y:cy+5,'text-anchor':'middle',fill:color,'font-size':kind==='server'?16:18,'font-family':'var(--mono)','font-weight':'600'});
  glyph.textContent=kind==='router'?'↔':kind==='firewall'?'▦':kind==='server'?'▤':kind==='spine'?'╬':kind==='leaf'?'◆':'✣'; g.append(glyph);
  return g;
}
function topoNodeGroup(n){
  const g=svg('g',{class:'node',tabindex:'0',role:'button','aria-label':`${n.id}, ${n.role}, ${n.state}`});
  g.style.cursor='pointer'; g.onclick=()=>{ const d=S.devices.find(x=>x.id===n.id); if(d) nav('devices',d.id); else toast(`${n.id}: ${n.state.toUpperCase()} · ${n.role} · topology sample node`); }; g.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();g.click();}};
  g.append(topoSvgIcon(n.kind,n.x,n.y,n.state));
  const dot=svg('circle',{class:`state-dot ${n.state}`,cx:n.x+38,cy:n.y-25,r:5}); g.append(dot);
  const label=svg('text',{class:'node-label',x:n.x,y:n.y+38,'text-anchor':'middle'}); label.textContent=n.id; g.append(label);
  const role=svg('text',{class:'node-role',x:n.x,y:n.y+53,'text-anchor':'middle'}); role.textContent=n.role; g.append(role);
  return g;
}
function topoEdge(a,b,l){
  const line=svg('line',{class:`link ${l.kind}${a.state==='down'||b.state==='down'?' dn':''}`,x1:a.x,y1:a.y,x2:b.x,y2:b.y});
  line.setAttribute('aria-label',`${a.id} ${l.ap} to ${b.id} ${l.bp}`); return line;
}
RENDER.topology = () => {
  const site=topoSite(), nodes=topoNodes(site), links=topoLinks(site,nodes), by=Object.fromEntries(nodes.map(n=>[n.id,n])), m=$('map');
  $('topo-name').textContent=site.name; $('topo-sub').textContent=`${site.type} · ${site.subnet}`;
  put($('topo-sites'), TOPO_SITES.map(x=>{
    const b=btn('', 'topo-site'); b.setAttribute('aria-pressed',String(x.id===topoSiteId)); b.setAttribute('aria-label',`Show ${x.name} topology`);
    const st=topoNodes(x).some(n=>n.state==='down')?'down':topoNodes(x).some(n=>n.state==='warn')?'warn':'up';
    b.append(el('span','site-name',x.name),el('span','site-type',x.type),(()=>{const z=el('span','site-live '+st);z.append(el('i'),document.createTextNode(st==='up'?'Live':st==='warn'?'Attention':'Device down'));return z;})()); b.onclick=()=>{topoSiteId=x.id;RENDER.topology();}; return b;
  }));
  const counts={router:0,firewall:0,dist:0,access:0,spine:0,leaf:0,server:0}; nodes.forEach(n=>counts[n.kind]++);
  put($('topo-kpis'), ...((site.type==='Location' ? [['Devices',nodes.length],['Links',links.length],['Access',counts.access],['Dist',counts.dist]] : [['Devices',nodes.length],['Links',links.length],['Spines',counts.spine],['Leafs',counts.leaf],['Servers',counts.server]]).map(([l,v])=>{const d=el('div','topo-kpi');d.append(el('b',null,String(v)),el('span',null,l));return d;})));
  const live=nodes.filter(n=>n.state==='up').length, warn=nodes.filter(n=>n.state==='warn').length, down=nodes.filter(n=>n.state==='down').length;
  put($('topo-side'), el('h4',null,'SITE INFORMATION'), ...[['Type',site.type],['Subnet',site.subnet],['Live devices',`${live}/${nodes.length}`],['Warnings',warn],['Down',down]].map(([a,b])=>{const d=el('div','detail-row');d.append(el('span',null,a),el('b',null,String(b)));return d;}), (()=>{const h=el('div','topo-device-list');h.append(el('h4',null,'KEY DEVICES'));nodes.filter(n=>['router','firewall','spine','leaf','dist'].includes(n.kind)).forEach(n=>{const d=el('div','topo-device '+n.state);d.append(el('i'),el('span',null,n.id),el('span','note',n.role));h.append(d);});return h;})());
  m.replaceChildren();
  links.forEach(l=>{m.append(topoEdge(by[l.a],by[l.b],l)); const a=by[l.a],b=by[l.b],lab=svg('text',{class:'pl',x:(a.x+b.x)/2,y:(a.y+b.y)/2-5,'text-anchor':'middle'}); lab.textContent=`${l.ap} ↔ ${l.bp}`; m.append(lab);});
  nodes.forEach(n=>m.append(topoNodeGroup(n)));
  m.setAttribute('aria-label',`${site.name} ${site.type} topology with ${nodes.length} devices and ${links.length} links`);
};

let alStatus='active', alLocation='all', alSeverity='all', alType='all', alQuery='';
const alertMeta = (a,i) => ({
  id:a.id || `INC-${String(i+1).padStart(3,'0')}`,
  location:a.location || (a.t.includes('JADE')||a.t.includes('ONYX')||a.t.includes('RUBY')||a.t.includes('CORE')?'SWITCHBACK':'SWITCHBACK'),
  type:a.type || (a.t.includes('CPU')?'Performance':a.t.includes('config')?'Configuration':a.t.includes('errors')?'Network':'Availability'),
  status:a.status || (a.acked?'acknowledged':'open'), first:a.first || a.m?.find(x=>x.startsWith('since '))?.replace('since ','') || a.t,
  impact:a.impact || (a.t.includes('JADE')?'Access connectivity may be unavailable for dependent endpoints.':a.t.includes('CORE')?'Dependent access devices may be affected.':'Potential service degradation.'),
  related:a.related || (a.t.includes('JADE')?2:a.t.includes('RUBY')?1:0),
});
function openAlertDrawer(a,i){
  document.querySelectorAll('.arch-drawer,.arch-drawer-backdrop').forEach(x=>x.remove());
  const m=alertMeta(a,i), back=el('div','arch-drawer-backdrop'); back.onclick=()=>{back.remove();d.remove()};
  const d=el('aside','arch-drawer'); const top=el('div'); top.style.display='flex';top.style.justifyContent='space-between';
  top.append(el('span','arch-status '+m.status,m.status)); top.append(btn('×','ghost sm',()=>{back.remove();d.remove()}));
  const h=el('h2',null,a.t); d.append(top,h,el('p','note',`${m.id} · ${m.location} · ${m.type}`));
  const grid=el('div','arch-detail-grid'); [['Severity',a.sev==='crit'?'Critical':a.sev==='warn'?'Warning':'Informational'],['Status',m.status],['First detected',m.first],['Duration','32 minutes'],['Probable impact',m.impact],['Related alerts',String(m.related)]].forEach(([x,y])=>{const q=el('div','arch-detail');q.append(el('span',null,x),el('b',null,y));grid.append(q)}); d.append(grid);
  d.append(el('h3',null,'Correlated evidence')); const tl=el('div','arch-timeline-mini');
  const evidence=a.t.includes('JADE')?[['09:12','Poller','3 consecutive polls missed'],['09:12','Alert','Device unavailable rule fired'],['09:15','Backup','SSH backup also failed']]:a.t.includes('RUBY')?[['09:29','Backup','Configuration change detected'],['09:31','Alert','CPU sustained threshold fired'],['09:44','Poller','Device still responding']]:[['08:44','Backup','Configuration change detected'],['08:47','Alert','Interface error threshold fired']];
  evidence.forEach(x=>{const q=el('div');q.append(el('b',null,`${x[0]} · ${x[1]}`),el('small',null,x[2]));tl.append(q)});d.append(tl);
  const acts=el('div','arch-alert-actions'); acts.style.marginTop='18px';
  if(m.status!=='acknowledged')acts.append(btn('Acknowledge','primary',()=>{a.acked=true;a.status='acknowledged';logEvent('Alert',`Alert acknowledged: ${a.t}.`,'info');back.remove();d.remove();RENDER.alerts()}));
  acts.append(btn('View timeline','ghost',()=>{back.remove();d.remove();nav('timeline')}),btn('View topology','ghost',()=>{back.remove();d.remove();nav('topology')}),btn('Notify now','ghost',()=>{toast('Notification queued for the configured policy.');logEvent('Notification',`Manual notification requested for ${m.id}.`,'info')}));
  if(m.status==='acknowledged')acts.append(btn('Resolve','primary',()=>{a.status='resolved';a.acked=true;logEvent('Alert',`Incident resolved: ${a.t}.`,'info');back.remove();d.remove();RENDER.alerts()}));
  d.append(acts);document.body.append(back,d);
}
RENDER.alerts = () => {
  const metas=S.alerts.map((a,i)=>alertMeta(a,i));
  const counts={critical:metas.filter(m=>m.status!=='resolved'&&S.alerts[metas.indexOf(m)].sev==='crit').length, warning:metas.filter(m=>m.status!=='resolved'&&S.alerts[metas.indexOf(m)].sev==='warn').length, acknowledged:metas.filter(m=>m.status==='acknowledged').length, resolved:metas.filter(m=>m.status==='resolved').length};
  put($('al-kpis'),[['Critical',counts.critical,'crit'],['Warning',counts.warning,'warn'],['Acknowledged',counts.acknowledged,''],['Resolved',counts.resolved,''],['Open incidents',metas.filter(m=>m.status==='open').length,'']].map(x=>{const q=el('div','arch-alert-kpi');q.append(el('b',null,String(x[1])),el('span',null,x[0]));return q}));
  const list=metas.map((m,i)=>({m,a:S.alerts[i],i})).filter(x=>(alStatus==='all'||(alStatus==='active'&&x.m.status==='open')||(alStatus==='acknowledged'&&x.m.status==='acknowledged')||(alStatus==='resolved'&&x.m.status==='resolved'))&&(alLocation==='all'||x.m.location===alLocation)&&(alSeverity==='all'||x.a.sev===alSeverity)&&(alType==='all'||x.m.type===alType)&&(!alQuery||`${x.a.t} ${x.m.location} ${x.m.type}`.toLowerCase().includes(alQuery)));
  $('al-count').textContent=`${list.length} shown`;
  put($('al-list'), list.length?list.map(x=>{const row=el('div','arch-incident');const dot=el('i','arch-incident-dot '+x.a.sev);const main=el('div','arch-incident-main');main.append(el('h3',null,x.a.t));const meta=el('div','arch-incident-meta');[x.m.location,x.m.type,x.m.first].forEach(z=>meta.append(el('span',null,z)));main.append(meta);main.append(el('div','arch-incident-impact',x.m.impact));if(x.m.related)main.append(el('div','arch-incident-related',`${x.m.related} related alert${x.m.related===1?'':'s'} correlated`));const acts=el('div','arch-incident-actions');acts.append(el('span','arch-status '+x.m.status,x.m.status));acts.append(btn('Investigate','ghost sm',()=>openAlertDrawer(x.a,x.i)));if(x.m.status==='open')acts.append(btn('Acknowledge','ack sm',()=>{x.a.acked=true;x.a.status='acknowledged';logEvent('Alert',`Alert acknowledged: ${x.a.t}.`);RENDER.alerts();updateBadges()}));row.append(dot,main,acts);return row}):[el('p','empty','No alerts match these filters.')]);
  put($('rule-rows'), RULES.map(([n,c,s])=>{const tr=el('tr'),nm=el('td');nm.append(el('span',null,n));const cond=el('div',null,c);cond.style.cssText='color:var(--ink-3);font-size:12px;margin-top:2px';nm.append(cond);const sev=el('td','num',s);sev.style.color=s==='Critical'?'var(--down)':s==='Warning'?'var(--warn)':'var(--ink-3)';tr.append(nm,sev);return tr}));
};
RENDER.notifications=()=>{};

/* =====================================================================
   Investigation tools
   ===================================================================== */
let findQ='';
RENDER.finder=()=>{
  const v=$('view-finder'),tb=el('div','toolbar'),q=el('input','ctl'); q.type='search'; q.placeholder='MAC address or IP address'; q.value=findQ; q.setAttribute('aria-label','Find MAC or IP');
  const card=el('div','card'); card.append(el('h2',null,'Endpoint location')); const body=el('div','finder-result');
  const paint=()=>{findQ=q.value.trim().toLowerCase(); body.replaceChildren(); if(!findQ){body.append(el('p','empty','Enter an IP address or MAC address.'));return;} const match=S.devices.find(d=>d.ip.toLowerCase()===findQ)||null; if(match){const link=S.links.find(l=>l.a===match.id||l.b===match.id); body.append(el('div','name',match.id),el('div','meta',`${match.ip} · ${match.model}`)); if(link){const remote=link.a===match.id?link.b:link.a; body.append(el('div','path',el('span',null,match.id),el('b',null,'→'),el('span',null,link.ap),el('b',null,'→'),el('span',null,remote),el('b',null,'→'),el('span',null,link.bp)));} body.append(el('p',null,'Management address found in ARCH inventory. Endpoint MAC learning can be connected to the same view when the backend supplies MAC/ARP tables.'));return;} const hits=[]; S.devices.forEach(d=>d.ports.forEach(p=>{if((p.desc||'').toLowerCase().includes(findQ))hits.push({d,p})})); if(hits.length){hits.forEach(({d,p})=>{const row=el('div');row.append(el('b',null,d.id),` · ${p.name} · VLAN ${p.vlan||'—'} · ${p.desc||'no description'}`);body.append(row);});}else body.append(el('p','empty','No endpoint or interface matches this value.'));}; q.oninput=paint; tb.append(q); put(v,tb,card); paint();
};
RENDER.timeline=()=>{
  const v=$('view-timeline'),tb=el('div','toolbar'),sel=el('select','ctl'); sel.setAttribute('aria-label','Incident device'); sel.append(new Option('JADE-SW6-WH','JADE-SW6-WH')); S.devices.forEach(d=>{if(d.id!=='JADE-SW6-WH')sel.append(new Option(d.id,d.id));});
  const card=el('div','card'),h=el('h2',null,'Correlated incident timeline');const list=el('div','timeline'); card.append(h,list);
  const add=(when,kind,text)=>{const r=el('div','item');r.append(el('div','when',when),el('div','kind',kind),el('div','wrap',text));list.append(r)};
  function paint(){list.replaceChildren();const id=sel.value;const dev=S.devices.find(d=>d.id===id); if(id==='JADE-SW6-WH'){add('09:12:31','SYSLOG','ONYX-SW2-NW Gi1/0/6 changed state to down');add('09:12:38','POLLER','JADE-SW6-WH missed poll 3 of 3');add('09:12:40','ALERT','JADE-SW6-WH became unreachable');add('09:15:03','BACKUP','Configuration backup failed: SSH timed out');} else {S.events.filter(e=>e.text.includes(id)).slice(0,10).forEach(e=>add(e.t,e.cat,e.text));if(!list.children.length)add(nowStr(),'INFO',`${id} has no correlated incident in the sample window.`);} card.append(list); put(v,tb,card);}
  sel.onchange=paint;tb.append(sel,el('span','note','Correlates device state, topology, syslog, alerts, backups and AAA records.'));paint();
};
RENDER.compliance=()=>{
  const v=$('view-compliance'),tb=el('div','toolbar'),sel=el('select','ctl');sel.setAttribute('aria-label','Device');S.devices.forEach(d=>sel.append(new Option(d.id,d.id)));const card=el('div','card'),h=el('h2',null,'Configuration compliance'),body=el('div'); card.append(h,body);
  const controls=[['SSH only on VTY',d=>{const t=S.cfg[d.id]?.versions[0]?.text;return t!=null&&!/transport input (ssh telnet|telnet|all)/.test(t);}],['NTP matches 10.99.0.1',d=>S.cfg[d.id]?.versions[0]?.text.includes('ntp server 10.99.0.1')],['AAA enabled',d=>S.cfg[d.id]?.versions[0]?.text.includes('aaa new-model')],['Logging configured',d=>S.cfg[d.id]?.versions[0]?.text.includes('logging host')],['SNMP community is not exposed',d=>S.cfg[d.id]?.versions[0]?.text.includes('********')]];
  const paint=()=>{body.replaceChildren();const d=S.devices.find(x=>x.id===sel.value);controls.forEach(([name,fn])=>{const ok=!!fn(d),r=el('div','incident '+(ok?'':'warn'));r.style.borderLeftColor=ok?'var(--up)':'var(--warn)';r.append(el('h3',null,`${ok?'✓':'⚠'} ${name}`),el('div','meta',ok?'Pass':'Action required'));body.append(r);});};sel.onchange=paint;tb.append(sel,el('span','note','Rules are explicit and explainable; no opaque compliance score.'));card.append(h,body);put(v,tb,card);paint();
};

/* =====================================================================
   Configurations (backup viewer)
   ===================================================================== */
let cfgSel = 'ONYX-SW2-NW', cfgVer = 0, cfgQuery = '';
function highlight(text, q) {
  const tx = el('span', 'tx'); if (!q) { tx.textContent = text.length ? text : ' '; return tx; }
  const re = new RegExp('(' + q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'ig');
  text.split(re).forEach((part, i) => { if (i % 2) { const m = el('mark'); m.textContent = part; tx.append(m); } else tx.append(document.createTextNode(part)); });
  return tx;
}
RENDER.configs = () => {
  const v = $('view-configs');
  if (!S.devices.find(d => d.id === cfgSel)) cfgSel = S.devices[0] && S.devices[0].id;
  if (!cfgSel) { put(v, el('p', 'empty', 'No devices to show. Add a device first.')); return; }
  const list = el('div', 'card list'); list.append(el('h2', null, 'Devices'));
  S.devices.forEach(d => {
    const c = S.cfg[d.id], di = driftInfo(d.id), it = el('div', 'item');
    it.setAttribute('aria-current', d.id === cfgSel ? 'true' : 'false');
    const main = el('div', 'cfg-device-main');
    const a = el('div', 'a'); a.append(el('span', 'pill ' + (c && c.fail ? 'down' : c ? 'up' : ''), ''), el('b', null, d.id));
    const status = !c ? 'No backup yet' : c.fail ? `Backup failed — ${c.fail}` : `Running config backed up ${c.versions[0].label.toLowerCase()}`;
    main.append(a, el('div', 'b', status + (di.status === 'drift' ? ', drifted' : '')));

    const state = el('span', 'cfg-backup-state ' + (!c ? 'pending' : c.fail ? 'bad' : 'ok'));
    state.append(el('span', 'backup-light'));
    state.append(el('span', null, !c ? 'Pending' : c.fail ? 'Backup failed' : 'Backup OK'));
    state.title = !c ? 'No running configuration backup exists yet' : c.fail ? `Latest backup failed: ${c.fail}` : `Running configuration backed up ${c.versions[0].label}`;

    const actions = el('div', 'cfg-backup-actions');
    actions.append(state, btn('Back up now', 'ghost sm', e => {
      e.stopPropagation();
      backupNow(d.id, null);
    }));
    const row = el('div','cfg-device-row'); row.append(main, actions);
    it.append(row);
    it.onclick = () => { cfgSel = d.id; cfgVer = 0; cfgQuery = ''; RENDER.configs(); };
    list.append(it);
  });
  const c = S.cfg[cfgSel], viewer = el('div', 'card'), wrap = el('div', 'cols'), right = el('div');
  wrap.append(list, right);
  if (!c) { viewer.append(el('h2', null, cfgSel), el('p', 'empty', 'ARCH has not backed up this device yet. The first backup runs after discovery finishes.')); right.append(viewer); put(v, wrap); return; }
  if (cfgVer >= c.versions.length) cfgVer = 0;
  const ver = c.versions[cfgVer], status = el('span', 'note'); status.setAttribute('role', 'status'); status.style.cssText = 'color:var(--ink-3);font-size:12.5px';
  const h = el('h2'); h.append(el('span', 'mono', cfgSel));
  const acts = el('span', 'acts');
  const sel = el('select', 'ctl'); sel.setAttribute('aria-label', 'Version');
  c.versions.forEach((x, i) => sel.append(new Option(`${x.label}${i === 0 ? ' (current)' : ''}`, i)));
  sel.value = cfgVer; sel.onchange = () => { cfgVer = +sel.value; RENDER.configs(); };
  acts.append(status, sel,
    btn('Back up now', 'ghost', () => backupNow(cfgSel, status)),
    btn('Copy', 'ghost', () => { navigator.clipboard && navigator.clipboard.writeText(ver.text).catch(() => {}); toast('Configuration copied. Secrets are masked.'); }),
    btn('Download', 'ghost', () => { const a = el('a'); a.href = URL.createObjectURL(new Blob([ver.text], { type: 'text/plain' })); a.download = `${cfgSel}-${ver.label.replace(/[^\w]+/g, '-')}.cfg`; document.body.append(a); a.click(); a.remove(); }));
  h.append(acts);
  const q = el('input', 'ctl'); q.type = 'search'; q.placeholder = 'Search this configuration'; q.value = cfgQuery; q.setAttribute('aria-label', 'Search this configuration'); q.style.cssText = 'width:260px;max-width:100%';
  const meta = el('div', 'meta-line');
  const mi = (l, t) => { const s = el('span', null, l + ' '); s.append(el('b', null, t)); return s; };
  meta.append(mi('Taken', ver.label), mi('Trigger', ver.note), mi('Lines', String(ver.text.split('\n').length)), mi('Secrets', 'masked'));
  const qrow = el('div', 'meta-line'); qrow.append(q); const hits = el('span', null, ''); qrow.append(hits);
  const code = el('div', 'code');
  const paint = () => {
    const query = q.value.trim(); cfgQuery = q.value; code.replaceChildren(); let n = 0, first = null;
    ver.text.split('\n').forEach((line, i) => {
      const hit = query && line.toLowerCase().includes(query.toLowerCase()); if (hit) n++;
      const row = el('div', 'ln ' + (hit ? 'hit' : cfgClass(line))); row.append(el('span', 'no', String(i + 1)), el('span', 'sg', ''), highlight(line, hit ? query : ''));
      if (hit && !first) first = row; code.append(row);
    });
    hits.textContent = query ? `${n} matching ${n === 1 ? 'line' : 'lines'}` : ''; if (first) first.scrollIntoView({ block: 'nearest' });
  };
  q.oninput = paint; paint();
  const failBanner = c.fail ? el('div', 'banner bad') : null;
  if (failBanner) failBanner.append(el('span', null, `Backup failed: ${c.fail} Showing the last good copy.`));
  viewer.append(h, meta, qrow, code);
  right.append(...[failBanner, viewer].filter(Boolean));
  put(v, wrap);
};
function backupNow(id, statusEl) {
  if (HOOK.backupNow && HOOK.backupNow(id, statusEl) !== false) return;      // backend handled it
  const d = S.devices.find(x => x.id === id);
  if (!d) return;
  if (statusEl) statusEl.textContent = 'Backing up…';
  setTimeout(() => {
    const c = S.cfg[id];
    if (d.state === 'down') {
      if (statusEl) statusEl.textContent = 'Backup failed';
      if (c) c.fail = 'SSH connection timed out.';
      logEvent('Backup', `Manual backup failed for ${id}: SSH connection timed out.`, 'crit');
      RENDER.configs();
      return;
    }
    if (c) {
      c.fail = null;
      c.versions[0].label = 'just now';
      c.versions[0].note = 'Manual backup';
    }
    if (statusEl) statusEl.textContent = 'Backup OK';
    logEvent('Backup', `Manual backup of ${id} completed successfully.`);
    toast(`Running configuration backed up for ${id}.`);
    RENDER.configs();
  }, 700);
}

/* =====================================================================
   Config drift
   ===================================================================== */
let driftSel = null;
const changedBy = id => S.aaa.find(r => r.dev === id && r.cfg);
const acceptBaseline = id => {
  if (HOOK.acceptBaseline && HOOK.acceptBaseline(id) !== false) return;      // backend handled it
  const c = S.cfg[id], i = driftInfo(id); c.baseline = c.versions[0].text;    // offline demo fallback
  logEvent('Backup', `nana accepted the current configuration of ${id} as its baseline (+${i.add} −${i.del}).`); toast(`Baseline updated for ${id}.`); rerender();
};
RENDER.drift = () => {
  const v = $('view-drift'), rows = S.devices.map(d => ({ d, i: driftInfo(d.id) })), n = rows.filter(r => r.i.status === 'drift').length;
  if (!driftSel || !S.devices.find(d => d.id === driftSel)) driftSel = (rows.find(r => r.i.status === 'drift') || rows[0] || {}).d?.id;
  const banner = el('div', 'banner' + (n ? '' : ' ')); banner.style.display = n ? '' : 'none';
  banner.append(el('span', null, `${n} ${n === 1 ? 'device differs' : 'devices differ'} from the approved baseline. Review each change, then accept it as the new baseline.`));
  const card = el('div', 'card scroll'); card.append(el('h2', null, 'Devices'));
  const t = el('table');
  t.innerHTML = '<thead><tr><th>Device</th><th>Status</th><th>Changes</th><th>Detected</th><th>Changed by</th></tr></thead>';
  const tb = el('tbody');
  rows.forEach(({ d, i }) => {
    const tr = el('tr', 'clickable' + (d.id === driftSel ? ' sel' : '')); tr.onclick = () => { driftSel = d.id; RENDER.drift(); };
    const nm = el('td'); nm.append(el('span', 'name', d.id));
    const st = el('td'); st.append(el('span', 'pill ' + (i.status === 'sync' ? 'up' : i.status === 'drift' ? 'warn' : i.status === 'failed' ? 'down' : ''),
      { sync: 'In sync', drift: 'Drifted', failed: 'Backup failed', none: 'No backup yet' }[i.status]));
    const ch = el('td'); if (i.status === 'drift') ch.append(el('span', 'tag add', `+${i.add}`), ' ', el('span', 'tag del', `−${i.del}`)); else ch.textContent = '—';
    const who = changedBy(d.id), c = S.cfg[d.id];
    tr.append(nm, st, ch, el('td', null, i.status === 'drift' ? `Today ${c.versions[0].label.split(' ')[1]}` : '—'), el('td', 'mono', i.status === 'drift' && who ? `${who.user} from ${who.src}` : '—'));
    tb.append(tr);
  });
  t.append(tb); card.append(t);
  const detail = el('div', 'card'); detail.style.marginTop = '18px';
  if (driftSel) {
    const i = driftInfo(driftSel), who = changedBy(driftSel), c = S.cfg[driftSel];
    const h = el('h2'); h.append(el('span', 'mono', driftSel), el('span', 'note', i.status === 'drift' ? 'Approved baseline compared with the current configuration' : ''));
    h.lastChild.style.cssText = 'color:var(--ink-3);font-weight:400;font-size:13px';
    const acts = el('span', 'acts');
    if (i.status === 'drift') acts.append(
      btn('Copy diff', 'ghost', () => { const txt = i.ops.filter(o => o.t !== '=').map(o => o.t + ' ' + o.l).join('\n'); navigator.clipboard && navigator.clipboard.writeText(txt).catch(() => {}); toast('Diff copied.'); }),
      btn('Accept as new baseline', 'primary', () => acceptBaseline(driftSel)));
    h.append(acts); detail.append(h);
    if (i.status === 'drift') {
      const ml = el('div', 'meta-line'), mi = (l, tx) => { const s = el('span', null, l + ' '); s.append(el('b', null, tx)); return s; };
      ml.append(mi('Added', `${i.add} lines`), mi('Removed', `${i.del} lines`), mi('Baseline', c.versions[c.versions.length - 1].label));
      if (who) ml.append(mi('Changed by', `${who.user} from ${who.src} at ${who.t}, per AAA accounting`));
      detail.append(ml, diffView(i.ops));
    } else detail.append(el('p', 'empty', i.status === 'sync' ? 'This device matches its baseline. Nothing to review.' : i.status === 'failed' ? `The last backup failed: ${S.cfg[driftSel].fail}` : 'No backup exists yet.'));
  }
  put(v, banner, card, driftSel ? detail : null);
};

/* =====================================================================
   AAA
   ===================================================================== */
let aaaKind = 'all', aaaRes = 'all', aaaQ = '';
RENDER.aaa = () => {
  const v = $('view-aaa'), rows = S.aaa;
  const failed = rows.filter(r => r.kind === 'Authentication' && r.result === 'Failed'), denied = rows.filter(r => r.result === 'Denied');
  const local = rows.filter(r => r.method === 'local'), users = new Set(rows.map(r => r.user));
  const groups = {}; failed.forEach(r => { const k = `${r.user}|${r.src}|${r.dev}`; (groups[k] = groups[k] || []).push(r); });
  const burst = Object.values(groups).sort((a, b) => b.length - a.length)[0];
  const stats = el('div', 'stats');
  [['Failed logins', String(failed.length), failed.length ? 'warn' : 'ok'], ['Commands refused', String(denied.length), denied.length ? 'warn' : 'ok'], ['Logins on local accounts', String(local.length), local.length ? 'warn' : 'ok'], ['People who signed in', String(users.size), '']]
    .forEach(([l, n, c]) => { const s = el('div', 'stat ' + c); s.append(el('div', 'n mono', n), el('div', 'l', l)); stats.append(s); });
  let banner = null;
  if (burst && burst.length >= 3) { banner = el('div', 'banner bad'); const b = burst[0]; banner.append(el('span', null, `${burst.length} failed logins for ${b.user} from ${b.src} on ${b.dev} between ${burst[burst.length - 1].t} and ${burst[0].t}. Check whether that address belongs to a person or a script.`)); }
  const tb = el('div', 'toolbar');
  const kind = el('select', 'ctl'); kind.setAttribute('aria-label', 'Type'); [['all', 'All types'], ['Authentication', 'Authentication'], ['Authorization', 'Authorization'], ['Accounting', 'Accounting']].forEach(([k, l]) => kind.append(new Option(l, k))); kind.value = aaaKind;
  const res = el('select', 'ctl'); res.setAttribute('aria-label', 'Result'); [['all', 'All results'], ['Failed', 'Failed'], ['Denied', 'Denied'], ['Success', 'Success']].forEach(([k, l]) => res.append(new Option(l, k))); res.value = aaaRes;
  const q = el('input', 'ctl'); q.type = 'search'; q.placeholder = 'Search records'; q.value = aaaQ; q.setAttribute('aria-label', 'Search AAA records');
  const card = el('div', 'card scroll'), t = el('table'); t.innerHTML = '<thead><tr><th>Time</th><th>Device</th><th>User</th><th>From</th><th>Method</th><th>Type</th><th>Detail</th><th>Result</th></tr></thead>';
  const body = el('tbody'); t.append(body); card.append(t);
  const paint = () => {
    aaaKind = kind.value; aaaRes = res.value; aaaQ = q.value;
    const list = rows.filter(r => (aaaKind === 'all' || r.kind === aaaKind) && (aaaRes === 'all' || r.result === aaaRes) && (!aaaQ || (r.user + r.dev + r.event + r.src).toLowerCase().includes(aaaQ.toLowerCase())));
    put(body, list.length ? list.map(r => {
      const tr = el('tr'), rc = el('td'); rc.append(el('span', 'pill ' + (r.result === 'Success' ? 'up' : r.result === 'Failed' ? 'down' : 'warn'), r.result));
      const dv = el('td'); dv.append(el('span', 'name', r.dev));
      tr.append(el('td', 'mono', r.t), dv, el('td', null, r.user), el('td', 'mono', r.src), el('td', null, r.method), el('td', null, r.kind), el('td', 'wrap', r.event), rc); return tr;
    }) : (() => { const tr = el('tr'), td = el('td', 'empty', 'No records match these filters.'); td.colSpan = 8; tr.append(td); return tr; })());
  };
  kind.onchange = res.onchange = paint; q.oninput = paint; tb.append(kind, res, q); paint();
  put(v, stats, banner, tb, card);
};

/* =====================================================================
   Terminal
   ===================================================================== */
S.sessions = []; let curSession = null;
const CMDS = ['show version', 'show clock', 'show ip interface brief', 'show interfaces status', 'show lldp neighbors', 'show running-config'];
function openSession(id) {
  const d = S.devices.find(x => x.id === id); if (!d) return;
  const s = { id: Date.now() + Math.random(), dev: id, lines: [], hist: [], hi: -1, closed: false };
  s.lines.push({ k: 'sys', t: `Connecting to ${d.ip} port 22…` });
  if (d.state === 'down') { s.lines.push({ k: 'err', t: `ssh: connect to host ${d.ip} port 22: Connection timed out` }, { k: 'sys', t: 'Session closed.' }); s.closed = true; logEvent('User', `nana tried to open a terminal to ${id}. Connection timed out.`, 'warn'); }
  else { s.lines.push({ k: 'sys', t: 'Authenticated with TACACS+ as nana. This session is recorded.' }, { k: 'o', t: '' }); logEvent('User', `nana opened a terminal session to ${id}.`); }
  S.sessions.push(s); curSession = s.id; if (active === 'terminal') RENDER.terminal();
}
function termRun(s, raw) {
  const d = S.devices.find(x => x.id === s.dev), c = raw.trim().replace(/\s+/g, ' '); let lc = c.toLowerCase().replace(/^sh /, 'show ');
  if (!c) return [];
  if (lc === 'clear') { s.lines = []; return null; }
  if (lc === 'exit' || lc === 'logout') { s.closed = true; logEvent('User', `nana closed the terminal session to ${s.dev}.`); return [{ k: 'sys', t: 'Session closed.' }]; }
  if (lc === '?' || lc === 'help') return ['Commands available in this preview:', ...CMDS.map(x => '  ' + x), '  clear', '  exit'].map(t => ({ k: 'o', t }));
  if (lc === 'show version') return [`${d.model}, software version 15.2(7)E`, `${d.id} uptime is ${d.up.replace('d', ' days,').replace('h', ' hours')}`, 'Processor board ID FOC2138X0AB', `Management address ${d.ip}`].map(t => ({ k: 'o', t }));
  if (lc === 'show clock') { const n = new Date(); return [{ k: 'o', t: `${nowStr()}.000 UTC ${n.toDateString().replace(/^(\w+) (\w+) (\d+) (\d+)$/, '$1 $2 $3 $4')}` }]; }
  if (/^show ip int\w* br\w*$/.test(lc)) {
    const rows = d.ports.filter(p => p.state !== 'idle').slice(0, 8).map(p => `GigabitEthernet1/0/${String(p.n).padEnd(3)} unassigned      YES unset  ${p.state === 'down' ? 'down                  down' : 'up                    up  '}`);
    return ['Interface              IP-Address      OK? Method Status                Protocol', ...rows, `Vlan99                 ${d.ip.padEnd(15)} YES manual up                    up`].map(t => ({ k: 'o', t }));
  }
  if (/^show int\w* status$/.test(lc)) {
    const rows = d.ports.slice(0, 10).map(p => `Gi1/0/${String(p.n).padEnd(4)} ${(p.desc || '').slice(0, 18).padEnd(19)}${(p.state === 'idle' ? 'notconnect' : p.state === 'down' ? 'err-disabled' : 'connected').padEnd(13)}${String(p.vlan || 1).padEnd(7)}a-full  a-1000 10/100/1000BaseTX`);
    return ['Port      Name               Status       Vlan   Duplex  Speed Type', ...rows].map(t => ({ k: 'o', t }));
  }
  if (/^show lldp neighbors?$/.test(lc)) {
    const rows = S.links.filter(l => l.a === d.id || l.b === d.id).map(l => { const o = l.a === d.id; return `${(o ? l.b : l.a).padEnd(20)}${(o ? l.ap : l.bp).padEnd(15)}120        B,R             ${o ? l.bp : l.ap}`; });
    return ['Device ID           Local Intf     Hold-time  Capability      Port ID', ...rows, '', `Total entries displayed: ${rows.length}`].map(t => ({ k: 'o', t }));
  }
  if (/^show run\w*(-config)?$/.test(lc)) { const c2 = S.cfg[d.id]; return (c2 ? c2.versions[0].text.split('\n') : ['% No configuration available']).map(t => ({ k: 'o', t })); }
  return [{ k: 'err', t: `% Invalid input detected at '^' marker.` }, { k: 'o', t: 'Type ? to list the commands available in this preview.' }];
}
RENDER.terminal = () => {
  const v = $('view-terminal'); S.sessions = S.sessions.filter(s => S.devices.find(d => d.id === s.dev));
  const tb = el('div', 'toolbar'), sel = el('select', 'ctl'); sel.setAttribute('aria-label', 'Device');
  S.devices.forEach(d => sel.append(new Option(`${d.id}  ${d.ip}`, d.id)));
  tb.append(sel, btn('New session', 'primary', () => openSession(sel.value)), el('span', 'grow'), el('span', 'note', 'You never type or see the device password. ARCH signs in with the vaulted login.'));
  const card = el('div', 'card');
  if (!S.sessions.length) { card.append(el('p', 'empty', 'No open sessions. Pick a device and start one.')); put(v, tb, card); return; }
  if (!S.sessions.find(s => s.id === curSession)) curSession = S.sessions[0].id;
  const strip = el('div', 'tabstrip'); strip.setAttribute('role', 'tablist');
  S.sessions.forEach(s => {
    const t = el('div', 'tab'); t.setAttribute('role', 'tab'); t.setAttribute('aria-selected', String(s.id === curSession)); t.tabIndex = 0;
    t.append(el('span', null, s.dev)); const x = btn('×', 'x', e => { e.stopPropagation(); S.sessions = S.sessions.filter(q => q.id !== s.id); RENDER.terminal(); }); x.setAttribute('aria-label', `Close ${s.dev}`); t.append(x);
    t.onclick = () => { curSession = s.id; RENDER.terminal(); }; t.onkeydown = e => { if (e.key === 'Enter') t.click(); }; strip.append(t);
  });
  const s = S.sessions.find(q => q.id === curSession), term = el('div', 'term'); term.tabIndex = -1;
  s.lines.forEach(l => term.append(l.k === 'in' ? (() => { const d = el('div', 'o'); d.append(el('span', 'p', `${s.dev}# `), document.createTextNode(l.t)); return d; })() : el('div', 'o ' + l.k, l.t)));
  if (!s.closed) {
    const f = el('form'), p = el('span', 'p', `${s.dev}#`), inp = el('input'); inp.type = 'text'; inp.autocomplete = 'off'; inp.spellcheck = false; inp.setAttribute('aria-label', 'Command');
    f.append(p, inp);
    f.onsubmit = e => {
      e.preventDefault(); const c = inp.value; s.lines.push({ k: 'in', t: c }); if (c.trim()) { s.hist.push(c); }
      s.hi = s.hist.length; const out = termRun(s, c); if (out) s.lines.push(...out); RENDER.terminal();
    };
    inp.onkeydown = e => {
      if (e.key === 'ArrowUp' && s.hist.length) { e.preventDefault(); s.hi = Math.max(0, s.hi - 1); inp.value = s.hist[s.hi] || ''; }
      if (e.key === 'ArrowDown') { e.preventDefault(); s.hi = Math.min(s.hist.length, s.hi + 1); inp.value = s.hist[s.hi] || ''; }
    };
    term.append(f); term.onclick = () => inp.focus(); setTimeout(() => { inp.focus(); term.scrollTop = term.scrollHeight; }, 0);
  } else setTimeout(() => { term.scrollTop = term.scrollHeight; }, 0);
  const foot = el('div', 'termfoot'); foot.append(el('span', null, `Session to ${s.dev}${s.closed ? ' closed' : ' open'}`), el('span', null, 'Recorded for audit'), el('span', null, 'Try: show ip interface brief, show lldp neighbors, show running-config'));
  card.append(strip, term, foot); put(v, tb, card);
};

/* =====================================================================
   Service checks (Nagios-style)
   ===================================================================== */
let chkFilter = 'problems';
RENDER.checks = () => {
  const v = $('view-checks'), c = S.checks, count = s => c.filter(x => x.state === s).length;
  const hosts = S.devices, hostDown = hosts.filter(h => h.state === 'down').length;
  const stats = el('div', 'stats');
  [['Hosts up', `${hosts.length - hostDown} / ${hosts.length}`, hostDown ? 'bad' : 'ok'], ['OK', String(count('OK')), 'ok'], ['Warning', String(count('WARNING')), count('WARNING') ? 'warn' : ''], ['Critical', String(count('CRITICAL')), count('CRITICAL') ? 'bad' : ''], ['Unknown', String(count('UNKNOWN')), '']]
    .forEach(([l, n, cl]) => { const s = el('div', 'stat ' + cl); s.append(el('div', 'n mono', n), el('div', 'l', l)); stats.append(s); });
  const tb = el('div', 'toolbar'), seg = el('div', 'seg');
  [['problems', 'Problems only'], ['all', 'All checks']].forEach(([k, l]) => { const b = btn(l, '', () => { chkFilter = k; RENDER.checks(); }); b.setAttribute('aria-pressed', String(chkFilter === k)); seg.append(b); });
  tb.append(seg, el('span', 'grow'), btn('Add check', 'primary', openChk));
  const list = c.filter(x => chkFilter === 'all' || x.state !== 'OK'), byHost = {}; list.forEach(x => (byHost[x.host] = byHost[x.host] || []).push(x));
  const card = el('div', 'card scroll'), t = el('table'); t.innerHTML = '<thead><tr><th>Device</th><th>Check</th><th>Status</th><th>State</th><th>Last run</th><th>Plugin output</th><th></th></tr></thead>';
  const body = el('tbody');
  Object.entries(byHost).forEach(([host, items]) => items.forEach((x, i) => {
    const tr = el('tr', i === 0 ? 'first' : ''), h = el('td', 'host', i === 0 ? host : '');
    const stt = el('td'); stt.append(el('span', 'st ' + x.state, x.state));
    const type = el('td'); type.append(el('span', 'tag' + (x.type === 'SOFT' ? ' warn' : ''), `${x.type} ${x.att}`));
    const out = el('td', 'mono wrap', x.out), act = el('td', 'num');
    act.append(btn('Run now', 'ghost sm', () => { x.last = 'just now'; logEvent('Check', `nana ran ${x.svc} on ${x.host} on demand: ${x.state}.`); toast(`${x.svc} on ${x.host}: ${x.state}. ${x.out}`); RENDER.checks(); }));
    const svc = el('td'); svc.append(el('div', null, x.svc), (() => { const p = el('div', 'mono', x.plugin); p.style.cssText = 'color:var(--ink-3);font-size:11.5px'; return p; })());
    tr.append(h, svc, stt, type, el('td', 'num', x.last), out, act); body.append(tr);
  }));
  if (!list.length) { const tr = el('tr'), td = el('td', 'empty', 'Every check is passing.'); td.colSpan = 7; tr.append(td); body.append(tr); }
  t.append(body); card.append(t);
  const note = el('p', 'empty', 'A SOFT state means a check is failing but has not yet used all its retries, so no alert is sent. A HARD state alerts.'); note.style.cssText = 'padding:14px 4px;text-align:left';
  put(v, stats, tb, card, note);
};
function checkHint(){
  const [plugin]=($('c-plug').value||'').split('|');
  const row=$('check-target-row'); const target=$('c-target');
  const labels={check_icmp:'IP/hostname (optional)',check_ssh:'SSH port',check_tcp:'TCP port',check_http:'URL', 'check_http -C':'HTTPS URL / certificate target',check_snmp:'OID',check_dns:'DNS hostname'};
  target.placeholder=labels[plugin]||'Port, URL, OID or hostname';
  const cert=plugin==='check_http -C'; $('c-warn').dataset.direction=cert?'below':'above'; $('c-crit').dataset.direction=cert?'below':'above';
  row.querySelector('label').textContent=plugin==='check_icmp'?'Target (optional)':labels[plugin]||'Check target';
  $('c-warn').previousElementSibling.textContent=cert?'Warning when below':'Warning threshold'; $('c-crit').previousElementSibling.textContent=cert?'Critical when below':'Critical threshold';
}
$('c-plug').onchange=checkHint;
function openChk() {
  put($('c-host'), S.devices.map(d => new Option(d.id, d.id))); $('c-target').value=''; $('c-warn').value='100'; $('c-crit').value='500'; $('c-int').value='5 minutes'; $('c-ret').value='3'; checkHint(); dlgChk.showModal();
}
$('c-cancel').onclick = () => dlgChk.close();
$('c-save').onclick = () => {
  const [plugin, svc] = $('c-plug').value.split('|'), host = $('c-host').value, ret = Number($('c-ret').value), interval=$('c-int').value, target=$('c-target').value.trim(); if (!host) return;
  const d = S.devices.find(x => x.id === host); if(!d) return;
  if(plugin!=='check_icmp' && !target) return toast('This check requires a port, URL, OID or hostname.');
  const cert=plugin==='check_http -C'; const warn=Number($('c-warn').value), crit=Number($('c-crit').value);
  if(!Number.isFinite(warn)||!Number.isFinite(crit)) return toast('Thresholds must be numeric.');
  const initial = plugin==='check_http -C' ? 'PENDING' : 'PENDING';
  S.checks.push({ host, svc, plugin, target, warning:warn, critical:crit, interval, retries:ret, state:initial, out:'Check has not run yet.', att:`0/${ret}`, type:'PENDING', last:'never' });
  dlgChk.close(); logEvent('Check', `Added ${svc} check on ${host}; first run pending.`); toast(`${svc} check added and awaiting its first run.`); chkFilter='all'; rerender();
};

/* =====================================================================
   Latency (SmokePing-style)
   ===================================================================== */
let tgtSel = 4, range = '1d';
const RANGES = { '3h': { n: 60, label: 'Last 3 hours', tick: 10, fmt: i => { const m = 6 * 60 + 45 + i * 3; return `${pad(Math.floor(m / 60) % 24)}:${pad(m % 60)}`; } }, '1d': { n: 96, label: 'Last 24 hours', tick: 12, fmt: i => { const m = (9 * 60 + 45 + i * 15) % 1440; return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`; } }, '7d': { n: 84, label: 'Last 7 days', tick: 12, fmt: i => ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'][Math.floor(i / 12)] } };
function slots(t, rg) {
  const R = RANGES[rg], r = rnd(hash(t.name + rg)), out = [];
  for (let i = 0; i < R.n; i++) {
    const inEv = t.event && i > R.n * 0.62 && i < R.n * 0.68, base = t.base * (inEv ? 2.6 : 1), jit = t.jit * (inEv ? 4 : 1), lp = inEv ? 0.28 : t.loss;
    const s = []; let lost = 0;
    for (let k = 0; k < 10; k++) { if (r() < lp) { lost++; continue; } s.push(base + Math.abs(gauss(r)) * jit + (r() < 0.05 ? jit * 5 * r() : 0)); }
    s.sort((a, b) => a - b);
    out.push({ lost, med: s.length ? s[Math.floor(s.length / 2)] : null, p25: s[Math.floor(s.length * .25)], p75: s[Math.floor(s.length * .75)], min: s[0], max: s[s.length - 1] });
  }
  return out;
}
const lossColor = l => l === 0 ? 'var(--up)' : l <= 2 ? 'var(--warn)' : 'var(--down)';
function smoke(sl, W, H, big) {
  const m = big ? { l: 46, r: 12, t: 10, b: 24 } : { l: 2, r: 2, t: 2, b: 2 }, iw = W - m.l - m.r, ih = H - m.t - m.b;
  const top = Math.max(...sl.map(s => s.max || 0), 0.5), nice = [1, 2, 5, 10, 20, 50, 100, 200].find(x => x >= top * 1.08) || Math.ceil(top);
  const x = i => m.l + i / (sl.length - 1) * iw, y = v => m.t + ih - (v / nice) * ih;
  const s = svg('svg', { class: 'smoke', viewBox: `0 0 ${W} ${H}`, role: 'img' });
  if (big) for (let g = 0; g <= 4; g++) {
    const yy = m.t + ih * g / 4; s.append(svg('line', { class: 'grid', x1: m.l, x2: W - m.r, y1: yy, y2: yy }));
    const tx = svg('text', { class: 'ax', x: m.l - 6, y: yy + 3.5, 'text-anchor': 'end' }); tx.textContent = `${+(nice * (1 - g / 4)).toFixed(1)} ms`; s.append(tx);
  }
  const band = (lo, hi, cls) => {
    let up = '', dn = []; sl.forEach((q, i) => { if (q.med == null) return; up += `${up ? 'L' : 'M'}${x(i).toFixed(1)} ${y(q[hi]).toFixed(1)} `; dn.push(`L${x(i).toFixed(1)} ${y(q[lo]).toFixed(1)}`); });
    if (up) s.append(svg('path', { class: cls, d: up + dn.reverse().join(' ') + ' Z' }));
  };
  const step = iw / (sl.length - 1);
  sl.forEach((q, i) => { if (q.med == null) s.append(svg('rect', { class: 'lossbar', x: x(i) - step / 2, y: m.t, width: step, height: ih })); });
  band('min', 'max', 'band1'); band('p25', 'p75', 'band2');
  for (let i = 1; i < sl.length; i++) if (sl[i].med != null && sl[i - 1].med != null)
    s.append(svg('line', { x1: x(i - 1), y1: y(sl[i - 1].med), x2: x(i), y2: y(sl[i].med), stroke: lossColor(sl[i].lost), 'stroke-width': big ? 2 : 1.4, 'stroke-linecap': 'round' }));
  if (big) { const R = RANGES[range]; for (let i = 0; i < sl.length; i += R.tick) { const tx = svg('text', { class: 'ax', x: x(i), y: H - 6, 'text-anchor': i === 0 ? 'start' : 'middle' }); tx.textContent = R.fmt(i); s.append(tx); } }
  return s;
}
RENDER.latency = () => {
  const v = $('view-latency'); if (tgtSel >= S.targets.length) tgtSel = 0;
  if (!S.targets.length) { put(v, el('p', 'empty', 'No targets yet. Every device you add is measured automatically.')); return; }
  const list = el('div', 'card scroll'); list.append(el('h2', null, 'Targets'));
  const t = el('table'); t.innerHTML = '<thead><tr><th>Target</th><th class="num">Median</th><th class="num">Loss</th><th>Last 24 hours</th></tr></thead>'; const tb = el('tbody');
  S.targets.forEach((g, i) => {
    const sl = slots(g, '1d'), meds = sl.filter(q => q.med != null).map(q => q.med), lost = sl.reduce((a, q) => a + q.lost, 0) / (sl.length * 10) * 100;
    const allSamples=sl.flatMap(q=>q.med==null?[]:[q.min,q.p25,q.med,q.p75,q.max].filter(Number.isFinite)).sort((a,b)=>a-b), mid=Math.floor(allSamples.length/2), med=allSamples.length?(allSamples.length%2?allSamples[mid]:(allSamples[mid-1]+allSamples[mid])/2):null, tr = el('tr', 'clickable' + (i === tgtSel ? ' sel' : '')); tr.onclick = () => { tgtSel = i; RENDER.latency(); };
    const nm = el('td'); nm.append(el('div', 'name', g.name), (() => { const a = el('div', 'mono', g.addr); a.style.cssText = 'color:var(--ink-3);font-size:11.5px'; return a; })());
    const lc = el('td', 'num', lost >= 99.5 ? '100%' : lost.toFixed(lost < 10 ? 1 : 0) + '%'); lc.style.color = lost > 5 ? 'var(--down)' : lost > 0.5 ? 'var(--warn)' : '';
    const sp = el('td'); sp.style.cssText = 'width:130px;padding:6px 16px'; const mini = smoke(sl, 120, 30, false); mini.style.height = '28px'; sp.append(mini);
    tr.append(nm, el('td', 'num', med == null ? '—' : med.toFixed(1) + ' ms'), lc, sp); tb.append(tr);
  });
  t.append(tb); list.append(t);
  const g = S.targets[tgtSel], sl = slots(g, range), meds = sl.filter(q => q.med != null).map(q => q.med);
  const card = el('div', 'card'), h = el('h2'); h.append(el('span', null, g.name), (() => { const a = el('span', 'mono', g.addr); a.style.cssText = 'color:var(--ink-3);font-weight:400;font-size:12.5px'; return a; })());
  const seg = el('div', 'seg'); seg.classList.add('acts'); seg.style.marginLeft = 'auto';
  Object.keys(RANGES).forEach(k => { const b = btn(RANGES[k].label.replace('Last ', ''), '', () => { range = k; RENDER.latency(); }); b.setAttribute('aria-pressed', String(range === k)); seg.append(b); }); h.append(seg);
  const wrap = el('div'); wrap.style.padding = '12px 12px 4px'; wrap.append(smoke(sl, 1000, 300, true));
  const lg = el('div', 'legend'); lg.innerHTML = '<span><i style="background:var(--up)"></i>No loss</span><span><i style="background:var(--warn)"></i>1 to 2 of 10 pings lost</span><span><i style="background:var(--down)"></i>3 or more lost</span><span>Shaded bands: fastest to slowest ping in each round, and the middle half</span>';
  const tot = sl.reduce((a, q) => a + q.lost, 0) / (sl.length * 10) * 100;
  const sampleMeds=sl.filter(q=>q.med!=null).map(q=>q.med); const jitterVals=sampleMeds.slice(1).map((v,i)=>Math.abs(v-sampleMeds[i])); const jitter=jitterVals.length?jitterVals.reduce((a,b)=>a+b,0)/jitterVals.length:0; const worst=Math.max(...sl.map(q=>q.max||0));
  const tiles = el('div', 'tiles');
  [['Median', med != null ? med.toFixed(1) + ' ms' : '—'], ['Loss', tot >= 99.5 ? '100%' : tot.toFixed(1) + '%'], ['Jitter', jitterVals.length ? jitter.toFixed(1) + ' ms' : '—'], ['Slowest ping', Number.isFinite(worst) ? worst.toFixed(1) + ' ms' : '—'], ['Probe', '10 pings/min']].forEach(([l, n]) => { const d = el('div'); d.append(el('div', 'n', n), el('div', 'l', l)); tiles.append(d); });
  card.append(h, wrap, lg, tiles);
  const cols = el('div', 'cols lat'); cols.append(list, card);
  put(v, cols);
};

$('al-status-filter')?.replaceChildren(...[['active','Active'],['acknowledged','Acknowledged'],['resolved','Resolved'],['all','All']].map(([v,l])=>{const b=btn(l,'',()=>{alStatus=v;RENDER.alerts()});b.setAttribute('aria-pressed',String(alStatus===v));return b}));
$('al-location-filter')?.addEventListener('change',e=>{alLocation=e.target.value;RENDER.alerts()});
$('al-severity-filter')?.addEventListener('change',e=>{alSeverity=e.target.value;RENDER.alerts()});
$('al-type-filter')?.addEventListener('change',e=>{alType=e.target.value;RENDER.alerts()});
$('al-search')?.addEventListener('input',e=>{alQuery=e.target.value.trim().toLowerCase();RENDER.alerts()});
$('al-maintenance')?.addEventListener('click',()=>nav('notifications'));
$('al-rules')?.addEventListener('click',()=>document.querySelector('.arch-rule-card')?.scrollIntoView({behavior:'smooth'}));

/* =====================================================================
   Chrome
   ===================================================================== */
$('q').addEventListener('input', () => { if (active === 'overview') RENDER.overview(); else if (active === 'devices') RENDER.devices(); });
const sysLight = matchMedia('(prefers-color-scheme: light)').matches;
const savedTheme = localStorage.getItem('arch-theme'); if(savedTheme) document.documentElement.setAttribute('data-theme',savedTheme);
const currentTheme = () => document.documentElement.getAttribute('data-theme') || (sysLight ? 'light' : 'dark');
$('theme').textContent = currentTheme() === 'dark' ? 'Light' : 'Dark';
$('theme').onclick = () => { const next = currentTheme() === 'dark' ? 'light' : 'dark'; document.documentElement.setAttribute('data-theme', next); localStorage.setItem('arch-theme',next); $('theme').textContent = next === 'dark' ? 'Light' : 'Dark'; };
const beat = $('beat'); for (let i = 0; i < 24; i++) { const b = el('i'); b.style.height = (30 + Math.sin(i * 0.9) * 14 + (i % 3) * 8) + '%'; beat.append(b); }
let secs = 42; setInterval(() => { secs = secs >= 59 ? 0 : secs + 1; $('p-when').textContent = secs + 's ago'; }, 1000);
[dlgAdd, dlgRm, dlgChk].forEach(d => d.addEventListener('click', e => { if (e.target === d) d.close(); }));

if(!location.hash) history.replaceState({id:'overview'},'', '#/overview');
applyHash();
window.ARCH_APP = { S, RENDER, rerender, toast, nav, openEdit, validateAdd, showResult, get active() { return active; } };   // used by api-*.js
})();
