"""Configuration compliance driven by rules the administrator states.

Model
- A PROFILE says which devices it applies to (by role, by individual device, or all devices) and holds RULES.
- A RULE is a plain statement about the configuration:
      "<section>  must contain / must not contain  a line that <equals | starts with | contains | matches> <text>"
  plus a severity, an optional message (why it matters) and an optional fix.
- A device is checked against every enabled rule of every enabled profile that applies to it.
- Nothing is built in. Templates (see TEMPLATES) are only starting points an admin can copy into a profile.

Results are pass / fail / unknown / na. A device that no profile applies to is "No rules apply", never a pass.
Secrets are masked when configs are backed up, so rules check structure (is a line present?), not secret values.
"""
import csv, hashlib, io, json, re
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
from .db import connect

SEVERITIES = ("high", "medium", "low")
SEVERITY_ORDER = {"high": 3, "medium": 2, "low": 1}
KINDS = ("must_contain", "must_not_contain")
MODES = ("exact", "starts_with", "contains", "regex")
FAMILIES = ("any", "ios", "vrp")
LIMITS = dict(profiles=200, rules_per_profile=300, name=80, title=140, pattern=300, text=2000)


# ---------------------------------------------------------------------------------------------
# Config parsing
# ---------------------------------------------------------------------------------------------
class Config:
    """A running-config split into top-level lines and indented sections (works for IOS-style and Huawei VRP)."""

    def __init__(self, text: str):
        self.top: list[str] = []                       # every top-level line, stripped
        self.blocks: list[tuple[str, list[str]]] = []  # (header line, [indented child lines, stripped])
        cur = None
        for raw in text.replace("\r", "").split("\n"):
            s = raw.strip()
            if not s or s in ("!", "#"):
                cur = None
                continue
            if raw[0] not in " \t":
                self.top.append(s)
                cur = (s, [])
                self.blocks.append(cur)
            elif cur is not None:
                cur[1].append(s)

    def sections(self, name: str) -> list[tuple[str, list[str]]]:
        """Sections whose header is `name` or starts with `name` followed by a space (e.g. 'line vty' -> 'line vty 0 4')."""
        n = name.strip().lower()
        return [b for b in self.blocks if b[0].lower() == n or b[0].lower().startswith(n + " ")]


def family(vendor: str | None, text: str) -> str:
    """'ios' (Cisco-style syntax, also PLANET) or 'vrp' (Huawei). The config text wins over the saved driver."""
    if re.search(r"^sysname\s", text, re.M) or re.search(r"^(user-interface vty|info-center loghost)", text, re.M):
        return "vrp"
    if re.search(r"^hostname\s", text, re.M):
        return "ios"
    return "vrp" if (vendor or "").lower().startswith("huawei") else "ios"


# ---------------------------------------------------------------------------------------------
# The one generic check
# ---------------------------------------------------------------------------------------------
def line_matches(mode: str, pattern: str, line: str) -> bool:
    l, p = line.strip().lower(), pattern.strip().lower()
    if mode == "exact": return l == p
    if mode == "starts_with": return l.startswith(p)
    if mode == "contains": return p in l
    if mode == "regex": return re.search(pattern, line.strip(), re.I) is not None
    raise ValueError(f"Unknown match mode: {mode}")


def check_rule(cfg: Config, fam: str, rule: dict) -> tuple[str, str, list[str]]:
    """Returns (status, detail, evidence). `rule` needs: family, kind, section, mode, pattern."""
    if rule["family"] not in ("any", fam):
        return "na", f"Written for {'Huawei VRP' if rule['family'] == 'vrp' else 'Cisco IOS-style'} syntax; this device uses {'Huawei VRP' if fam == 'vrp' else 'Cisco IOS-style'}.", []
    try:
        hit = lambda line: line_matches(rule["mode"], rule["pattern"], line)
        must = rule["kind"] == "must_contain"
        section = (rule["section"] or "").strip()

        if not section:                                              # top-level lines
            found = [l for l in cfg.top if hit(l)]
            if must:
                return ("pass", f"Found in {len(found)} line(s).", found[:20]) if found else ("fail", "Required line not found.", [])
            return ("fail", f"{len(found)} forbidden line(s) found.", found[:20]) if found else ("pass", "No forbidden line present.", [])

        blocks = cfg.sections(section)                               # inside every matching section
        if not blocks:
            return ("fail", f"Section '{section}' was not found in this configuration.", []) if must \
                else ("pass", f"Section '{section}' is not present, so there is nothing to violate.", [])
        bad, good = [], []
        for header, kids in blocks:
            found = [k for k in kids if hit(k)]
            if must:
                (good if found else bad).append(f"{header}: {found[0]}" if found else f"{header}: required line missing")
            else:
                if found: bad.extend(f"{header}: {k}" for k in found)
                else: good.append(header)
        if bad:
            return "fail", (f"{len(bad)} problem(s) in {len(blocks)} '{section}' section(s)."), bad[:20]
        return "pass", f"All {len(blocks)} '{section}' section(s) comply.", good[:20]
    except re.error as e:
        return "unknown", f"The pattern is not a valid regular expression: {e}", []
    except Exception as e:
        return "unknown", f"Rule could not be evaluated: {type(e).__name__}", []


# ---------------------------------------------------------------------------------------------
# Validation
# ---------------------------------------------------------------------------------------------
def _text(v, field, limit, required=False) -> str:
    v = ("" if v is None else str(v)).strip()
    if required and not v: raise ValueError(f"{field} is required.")
    if len(v) > limit: raise ValueError(f"{field} is too long (maximum {limit} characters).")
    return v


def clean_rule(d: dict) -> dict:
    r = dict(
        title=_text(d.get("title"), "Rule name", LIMITS["title"], True),
        severity=d.get("severity", "medium"), family=d.get("family", "any"), kind=d.get("kind", ""), mode=d.get("mode", ""),
        section=_text(d.get("section"), "Section", 120), pattern=_text(d.get("pattern"), "Text to match", LIMITS["pattern"], True),
        message=_text(d.get("message"), "Message", LIMITS["text"]), fix=_text(d.get("fix"), "Suggested fix", LIMITS["text"]),
        enabled=1 if d.get("enabled", True) else 0)
    if r["severity"] not in SEVERITIES: raise ValueError("Severity must be high, medium or low.")
    if r["family"] not in FAMILIES: raise ValueError("Syntax must be any, ios or vrp.")
    if r["kind"] not in KINDS: raise ValueError("Choose whether the configuration must contain or must not contain the line.")
    if r["mode"] not in MODES: raise ValueError("Choose how the line is matched.")
    if r["mode"] == "regex":
        try: re.compile(r["pattern"], re.I)
        except re.error as e: raise ValueError(f"Not a valid regular expression: {e}")
    return r


def _clean_list(v, field) -> list[str]:
    if isinstance(v, str): v = [x for x in re.split(r"[,\n]+", v)]
    if not isinstance(v, list): raise ValueError(f"{field} must be a list.")
    out = []
    for x in v:
        x = str(x).strip()
        if x and x not in out:
            if len(x) > 120: raise ValueError(f"{field}: '{x[:20]}…' is too long.")
            out.append(x)
    return out


def clean_profile(d: dict) -> dict:
    p = dict(name=_text(d.get("name"), "Profile name", LIMITS["name"], True), description=_text(d.get("description"), "Description", LIMITS["text"]),
             all_devices=1 if d.get("all_devices") else 0, roles=_clean_list(d.get("roles", []), "Roles"),
             devices=_clean_list(d.get("devices", []), "Devices"), enabled=1 if d.get("enabled", True) else 0)
    if not p["all_devices"] and not p["roles"] and not p["devices"]:
        raise ValueError("Choose which devices this profile applies to: pick roles or devices, or tick 'All devices'.")
    return p


# ---------------------------------------------------------------------------------------------
# Templates: starting points only. Copying one into a profile makes an ordinary, editable rule.
# ---------------------------------------------------------------------------------------------
def _t(id, group, title, severity, fam, kind, section, mode, pattern, message, fix):
    return dict(id=id, group=group, title=title, severity=severity, family=fam, kind=kind, section=section, mode=mode,
                pattern=pattern, message=message, fix=fix)

TEMPLATES = [
    # Remote access
    _t("ios-vty-ssh", "Remote access", "Remote access allows SSH only", "high", "ios", "must_contain", "line vty", "exact", "transport input ssh",
       "Telnet sends logins and commands in clear text.", "line vty 0 15\n transport input ssh"),
    _t("vrp-vty-ssh", "Remote access", "Remote access allows SSH only", "high", "vrp", "must_contain", "user-interface vty", "exact", "protocol inbound ssh",
       "Telnet sends logins and commands in clear text.", "user-interface vty 0 4\n protocol inbound ssh"),
    _t("vrp-no-telnet", "Remote access", "Telnet server is off", "high", "vrp", "must_not_contain", "", "exact", "telnet server enable",
       "The Telnet server accepts clear-text logins.", "undo telnet server enable"),
    _t("ios-ssh-v2", "Remote access", "SSH version 2 only", "high", "ios", "must_contain", "", "exact", "ip ssh version 2",
       "SSH version 1 has known weaknesses.", "ip ssh version 2"),
    _t("vrp-stelnet", "Remote access", "SSH (STelnet) server is on", "medium", "vrp", "must_contain", "", "exact", "stelnet server enable",
       "Without it there is no secure remote access.", "stelnet server enable"),
    _t("ios-no-http", "Remote access", "HTTP server is off", "medium", "ios", "must_not_contain", "", "exact", "ip http server",
       "Unused management services widen the attack surface.", "no ip http server"),
    _t("vrp-no-http-ftp", "Remote access", "HTTP and FTP servers are off", "medium", "vrp", "must_not_contain", "", "regex", r"^(http|ftp) server enable$",
       "Unused management services widen the attack surface.", "undo http server enable\nundo ftp server enable"),
    _t("ios-vty-acl", "Remote access", "Remote access limited by ACL", "medium", "ios", "must_contain", "line vty", "regex", r"^access-class \S+ in\b",
       "Only management hosts should reach the VTY lines.", "line vty 0 15\n access-class MGMT-ONLY in"),
    _t("vrp-vty-acl", "Remote access", "Remote access limited by ACL", "medium", "vrp", "must_contain", "user-interface vty", "regex", r"^acl \S+ inbound",
       "Only management hosts should reach the VTY lines.", "user-interface vty 0 4\n acl 2000 inbound"),
    _t("ios-timeout", "Remote access", "Idle sessions time out", "medium", "ios", "must_not_contain", "line vty", "regex", r"^exec-timeout 0( 0)?$",
       "A timeout of 0 means sessions never end.", "line vty 0 15\n exec-timeout 10 0"),
    _t("vrp-timeout", "Remote access", "Idle sessions time out", "medium", "vrp", "must_not_contain", "user-interface vty", "regex", r"^idle-timeout 0( 0)?$",
       "A timeout of 0 means sessions never end.", "user-interface vty 0 4\n idle-timeout 10 0"),
    # Authentication
    _t("ios-aaa", "Authentication", "AAA is enabled", "high", "ios", "must_contain", "", "exact", "aaa new-model",
       "Central authentication and accounting need AAA.", "aaa new-model"),
    _t("vrp-aaa", "Authentication", "AAA is enabled", "high", "vrp", "must_contain", "", "exact", "aaa",
       "Central authentication and accounting need AAA.", "aaa"),
    _t("ios-aaa-remote", "Authentication", "Logins use TACACS+ or RADIUS", "medium", "ios", "must_contain", "", "regex", r"^aaa authentication login .*\bgroup (tacacs\+|radius)(\s|$)",
       "Local-only accounts are hard to audit and revoke.", "aaa authentication login default group tacacs+ local"),
    _t("vrp-aaa-remote", "Authentication", "Logins use TACACS+ or RADIUS", "medium", "vrp", "must_contain", "", "regex", r"^(hwtacacs|radius)-server template\b",
       "Local-only accounts are hard to audit and revoke.", "hwtacacs-server template <name>"),
    _t("ios-no-enable-pw", "Authentication", "No plain enable password", "high", "ios", "must_not_contain", "", "starts_with", "enable password",
       "'enable password' is stored in a reversible form.", "enable secret <password>"),
    _t("ios-no-user-pw", "Authentication", "No plain user passwords", "high", "ios", "must_not_contain", "", "regex", r"^username \S+ .*\bpassword\b",
       "Type 0 and type 7 passwords can be read back from the config.", "username <name> secret <password>"),
    _t("vrp-no-simple-pw", "Authentication", "No plain-text passwords", "high", "vrp", "must_not_contain", "aaa", "regex", r"\bpassword simple\b",
       "Simple passwords are stored in clear text.", "local-user <name> password irreversible-cipher <password>"),
    _t("ios-banner", "Authentication", "Login banner is set", "low", "ios", "must_contain", "", "regex", r"^banner (login|motd|exec)\b",
       "Legal warning banners are a common audit requirement.", "banner login ^Authorised use only^"),
    _t("vrp-banner", "Authentication", "Login banner is set", "low", "vrp", "must_contain", "", "regex", r"^header (login|shell)\b",
       "Legal warning banners are a common audit requirement.", "header login information \"Authorised use only\""),
    # SNMP
    _t("ios-no-snmp-rw", "SNMP", "No read-write SNMP community", "high", "ios", "must_not_contain", "", "regex", r"^snmp-server community\s+\S+(\s+view\s+\S+)?\s+RW\b",
       "A write community lets anyone who knows it change the device.", "no snmp-server community <name> RW"),
    _t("vrp-no-snmp-rw", "SNMP", "No read-write SNMP community", "high", "vrp", "must_not_contain", "", "starts_with", "snmp-agent community write",
       "A write community lets anyone who knows it change the device.", "undo snmp-agent community <name>"),
    _t("ios-snmp-v3", "SNMP", "SNMPv3 instead of v1/v2c", "medium", "ios", "must_not_contain", "", "starts_with", "snmp-server community",
       "v1/v2c communities are sent unencrypted.", "snmp-server group <g> v3 priv"),
    _t("vrp-snmp-v3", "SNMP", "SNMPv3 instead of v1/v2c", "medium", "vrp", "must_not_contain", "", "starts_with", "snmp-agent community",
       "v1/v2c communities are sent unencrypted.", "snmp-agent sys-info version v3"),
    # Logging and time
    _t("ios-logging", "Logging and time", "Logs go to a remote host", "medium", "ios", "must_contain", "", "regex", r"^logging (host )?\d{1,3}(\.\d{1,3}){3}",
       "Local logs are lost when a device fails or is tampered with. Edit the text to require your log server.", "logging host <ip>"),
    _t("vrp-logging", "Logging and time", "Logs go to a remote host", "medium", "vrp", "must_contain", "", "regex", r"^info-center loghost (?!source\b)\S+",
       "Local logs are lost when a device fails or is tampered with. Edit the text to require your log server.", "info-center loghost <ip>"),
    _t("ios-ntp", "Logging and time", "NTP server is configured", "medium", "ios", "must_contain", "", "regex", r"^ntp server \S+",
       "Wrong clocks break log correlation. Edit to an exact line (for example 'ntp server 10.0.0.1') to require your server.", "ntp server <ip>"),
    _t("vrp-ntp", "Logging and time", "NTP server is configured", "medium", "vrp", "must_contain", "", "regex", r"^ntp-service unicast-server \S+",
       "Wrong clocks break log correlation. Edit to an exact line to require your server.", "ntp-service unicast-server <ip>"),
]
TEMPLATE_BY_ID = {t["id"]: t for t in TEMPLATES}


# ---------------------------------------------------------------------------------------------
# Profiles and rules (CRUD)
# ---------------------------------------------------------------------------------------------
def _event(c, actor, text):
    from .backup import event
    event(c, "Compliance", "info", f"{actor}: {text}")


def _now():
    from .backup import utcnow
    return utcnow()


def _profile_dict(row, rules, devs) -> dict:
    p = dict(id=row["id"], name=row["name"], description=row["description"] or "", all_devices=bool(row["all_devices"]),
             roles=json.loads(row["roles"]), devices=json.loads(row["devices"]), enabled=bool(row["enabled"]),
             updated_at=row["updated_at"], updated_by=row["updated_by"])
    p["rules"] = [dict(id=r["id"], title=r["title"], severity=r["severity"], family=r["family"], kind=r["kind"], section=r["section"],
                       mode=r["mode"], pattern=r["pattern"], message=r["message"] or "", fix=r["fix"] or "", enabled=bool(r["enabled"])) for r in rules]
    p["device_ids"] = [d["id"] for d in devs if applies(p, d)]
    return p


def applies(profile: dict, dev) -> bool:
    if not profile["enabled"]: return False
    if profile["all_devices"]: return True
    role = (dev["role"] or "").strip().lower()
    return dev["id"] in profile["devices"] or (role != "" and role in [r.strip().lower() for r in profile["roles"]])


def list_profiles() -> dict:
    with connect() as c:
        devs = c.execute("SELECT id, role FROM arch_devices WHERE removed_at IS NULL ORDER BY id").fetchall()
        profs = c.execute("SELECT * FROM arch_compliance_profiles ORDER BY name COLLATE NOCASE").fetchall()
        out = [_profile_dict(p, c.execute("SELECT * FROM arch_compliance_rules WHERE profile_id=? ORDER BY position, id", (p["id"],)).fetchall(), devs) for p in profs]
    roles = sorted({d["role"] for d in devs if d["role"]})
    return {"profiles": out, "roles": roles, "devices": [{"id": d["id"], "role": d["role"] or ""} for d in devs]}


def get_profile(pid: int) -> dict:
    for p in list_profiles()["profiles"]:
        if p["id"] == pid: return p
    raise KeyError(pid)


def _insert_rule(c, pid, rule: dict):
    pos = c.execute("SELECT COALESCE(MAX(position),0)+1 FROM arch_compliance_rules WHERE profile_id=?", (pid,)).fetchone()[0]
    return c.execute("INSERT INTO arch_compliance_rules(profile_id,title,severity,family,kind,section,mode,pattern,message,fix,enabled,position) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
                     (pid, rule["title"], rule["severity"], rule["family"], rule["kind"], rule["section"], rule["mode"], rule["pattern"],
                      rule["message"], rule["fix"], rule["enabled"], pos)).lastrowid


def _check_rule_count(c, pid, adding=1):
    n = c.execute("SELECT COUNT(*) FROM arch_compliance_rules WHERE profile_id=?", (pid,)).fetchone()[0]
    if n + adding > LIMITS["rules_per_profile"]: raise ValueError(f"A profile can hold at most {LIMITS['rules_per_profile']} rules.")


def create_profile(data: dict, actor: str, starter: bool = False) -> dict:
    p = clean_profile(data)
    with connect() as c:
        if c.execute("SELECT COUNT(*) FROM arch_compliance_profiles").fetchone()[0] >= LIMITS["profiles"]:
            raise ValueError(f"At most {LIMITS['profiles']} profiles are supported.")
        if c.execute("SELECT 1 FROM arch_compliance_profiles WHERE lower(name)=lower(?)", (p["name"],)).fetchone():
            raise ValueError("A profile with this name already exists.")
        pid = c.execute("INSERT INTO arch_compliance_profiles(name,description,all_devices,roles,devices,enabled,created_by,created_at,updated_by,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
                        (p["name"], p["description"], p["all_devices"], json.dumps(p["roles"]), json.dumps(p["devices"]), p["enabled"], actor, _now(), actor, _now())).lastrowid
        if starter:
            for t in TEMPLATES: _insert_rule(c, pid, clean_rule(t))
        _event(c, actor, f"created compliance profile '{p['name']}'" + (" with the recommended rules." if starter else "."))
    evaluate_all()
    return get_profile(pid)


def update_profile(pid: int, data: dict, actor: str) -> dict:
    p = clean_profile(data)
    with connect() as c:
        if not c.execute("SELECT 1 FROM arch_compliance_profiles WHERE id=?", (pid,)).fetchone(): raise KeyError(pid)
        if c.execute("SELECT 1 FROM arch_compliance_profiles WHERE lower(name)=lower(?) AND id<>?", (p["name"], pid)).fetchone():
            raise ValueError("A profile with this name already exists.")
        c.execute("UPDATE arch_compliance_profiles SET name=?,description=?,all_devices=?,roles=?,devices=?,enabled=?,updated_by=?,updated_at=? WHERE id=?",
                  (p["name"], p["description"], p["all_devices"], json.dumps(p["roles"]), json.dumps(p["devices"]), p["enabled"], actor, _now(), pid))
        _event(c, actor, f"changed compliance profile '{p['name']}'.")
    evaluate_all()
    return get_profile(pid)


def delete_profile(pid: int, actor: str):
    with connect() as c:
        row = c.execute("SELECT name FROM arch_compliance_profiles WHERE id=?", (pid,)).fetchone()
        if not row: raise KeyError(pid)
        c.execute("DELETE FROM arch_compliance_rules WHERE profile_id=?", (pid,))
        c.execute("DELETE FROM arch_compliance_profiles WHERE id=?", (pid,))
        _event(c, actor, f"deleted compliance profile '{row['name']}'.")
    evaluate_all()


def add_rule(pid: int, data: dict, actor: str) -> dict:
    r = clean_rule(data)
    with connect() as c:
        row = c.execute("SELECT name FROM arch_compliance_profiles WHERE id=?", (pid,)).fetchone()
        if not row: raise KeyError(pid)
        _check_rule_count(c, pid)
        _insert_rule(c, pid, r)
        _event(c, actor, f"added rule '{r['title']}' to profile '{row['name']}'.")
    evaluate_all()
    return get_profile(pid)


def add_templates(pid: int, ids: list[str], actor: str) -> dict:
    bad = [i for i in ids if i not in TEMPLATE_BY_ID]
    if bad: raise ValueError(f"Unknown template: {bad[0]}")
    with connect() as c:
        row = c.execute("SELECT name FROM arch_compliance_profiles WHERE id=?", (pid,)).fetchone()
        if not row: raise KeyError(pid)
        _check_rule_count(c, pid, len(ids))
        for i in ids: _insert_rule(c, pid, clean_rule(TEMPLATE_BY_ID[i]))
        _event(c, actor, f"added {len(ids)} template rule(s) to profile '{row['name']}'.")
    evaluate_all()
    return get_profile(pid)


def update_rule(rid: int, data: dict, actor: str) -> dict:
    r = clean_rule(data)
    with connect() as c:
        row = c.execute("SELECT profile_id FROM arch_compliance_rules WHERE id=?", (rid,)).fetchone()
        if not row: raise KeyError(rid)
        c.execute("UPDATE arch_compliance_rules SET title=?,severity=?,family=?,kind=?,section=?,mode=?,pattern=?,message=?,fix=?,enabled=? WHERE id=?",
                  (r["title"], r["severity"], r["family"], r["kind"], r["section"], r["mode"], r["pattern"], r["message"], r["fix"], r["enabled"], rid))
        c.execute("UPDATE arch_compliance_profiles SET updated_by=?, updated_at=? WHERE id=?", (actor, _now(), row["profile_id"]))
        _event(c, actor, f"changed rule '{r['title']}'.")
    evaluate_all()
    return get_profile(row["profile_id"])


def delete_rule(rid: int, actor: str) -> dict:
    with connect() as c:
        row = c.execute("SELECT profile_id, title FROM arch_compliance_rules WHERE id=?", (rid,)).fetchone()
        if not row: raise KeyError(rid)
        c.execute("DELETE FROM arch_compliance_rules WHERE id=?", (rid,))
        _event(c, actor, f"deleted rule '{row['title']}'.")
    evaluate_all()
    return get_profile(row["profile_id"])


def test_rule(data: dict, device_id: str) -> dict:
    """Try a rule against a device's latest config without saving anything."""
    r = clean_rule(data)
    with connect() as c:
        dev = c.execute("SELECT id, vendor FROM arch_devices WHERE id=? AND removed_at IS NULL", (device_id,)).fetchone()
        ver = c.execute("SELECT text FROM arch_config_versions WHERE device_id=? ORDER BY id DESC LIMIT 1", (device_id,)).fetchone()
    if not dev: raise KeyError(device_id)
    if not ver: raise ValueError("This device has no stored configuration yet.")
    status, detail, ev = check_rule(Config(ver["text"]), family(dev["vendor"], ver["text"]), r)
    return {"status": status, "detail": detail, "evidence": ev}


# ---------------------------------------------------------------------------------------------
# Evaluation
# ---------------------------------------------------------------------------------------------
def _applicable(c, dev) -> list[dict]:
    """Enabled profiles that apply to this device, each with its enabled rules."""
    out = []
    for p in c.execute("SELECT * FROM arch_compliance_profiles WHERE enabled=1 ORDER BY id").fetchall():
        prof = dict(all_devices=bool(p["all_devices"]), roles=json.loads(p["roles"]), devices=json.loads(p["devices"]), enabled=True)
        if not applies(prof, dev): continue
        rules = [dict(r) for r in c.execute("SELECT * FROM arch_compliance_rules WHERE profile_id=? AND enabled=1 ORDER BY position, id", (p["id"],)).fetchall()]
        if rules: out.append({"id": p["id"], "name": p["name"], "rules": rules})
    return out


def _today() -> str:
    return datetime.now(timezone.utc).date().isoformat()


def _exemptions_for(c, device_id: str) -> list[dict]:
    """Every exemption on a device. `active` is false once its expiry date has passed."""
    today = _today()
    out = []
    for e in c.execute("SELECT * FROM arch_compliance_exemptions WHERE device_id=? ORDER BY id", (device_id,)).fetchall():
        d = dict(e); d["active"] = not d["expires_at"] or d["expires_at"] >= today; out.append(d)
    return out


def evaluate_device(device_id: str, force: bool = False) -> dict | None:
    """Evaluate the newest stored config of one device and store the result. None if the device has no config."""
    with connect() as c:
        dev = c.execute("SELECT id, vendor, role FROM arch_devices WHERE id=? AND removed_at IS NULL", (device_id,)).fetchone()
        ver = c.execute("SELECT id, text FROM arch_config_versions WHERE device_id=? ORDER BY id DESC LIMIT 1", (device_id,)).fetchone()
        if not dev or not ver: return None
        profiles = _applicable(c, dev)
        exem = {e["rule_id"]: e for e in _exemptions_for(c, device_id) if e["active"]}
        # Anything that can change a result is part of the signature, so an exemption added, removed or expired re-checks the device.
        sig_src = {"profiles": profiles, "exemptions": sorted((e["rule_id"], e["reason"], e["expires_at"] or "") for e in exem.values())}
        sig = hashlib.sha256(json.dumps(sig_src, sort_keys=True, default=str).encode()).hexdigest()[:16]
        last = c.execute("SELECT id, version_id, policy_hash FROM arch_compliance_runs WHERE device_id=? ORDER BY id DESC LIMIT 1", (device_id,)).fetchone()
        if last and not force and last["version_id"] == ver["id"] and last["policy_hash"] == sig:
            return {"run_id": last["id"], "skipped": True}
        cfg, fam = Config(ver["text"]), family(dev["vendor"], ver["text"])
        results = []                                   # (profile, rule, status, detail, evidence, underlying)
        for p in profiles:
            for r in p["rules"]:
                status, detail, ev = check_rule(cfg, fam, r)
                underlying = None
                if status in ("fail", "unknown") and r["id"] in exem:   # a passing rule stays a pass, so a stale exemption never hides good news
                    underlying, status = status, "exempt"
                results.append((p, r, status, detail, ev, underlying))
        n = lambda s: sum(1 for x in results if x[2] == s)
        fails = [x[1]["severity"] for x in results if x[2] == "fail"]
        worst = max(fails, key=lambda s: SEVERITY_ORDER[s]) if fails else None
        if last and last["version_id"] == ver["id"] and last["policy_hash"] == sig:
            run_id = last["id"]            # forced re-check with nothing changed: refresh the findings, leave the history as it is
        else:
            run_id = c.execute("INSERT INTO arch_compliance_runs(device_id,version_id,evaluated_at,policy_hash,passed,failed,unknown,na,exempt,worst) VALUES(?,?,?,?,?,?,?,?,?,?)",
                               (device_id, ver["id"], _now(), sig, n("pass"), n("fail"), n("unknown"), n("na"), n("exempt"), worst)).lastrowid
        c.execute("DELETE FROM arch_compliance_findings WHERE device_id=?", (device_id,))
        c.executemany("INSERT INTO arch_compliance_findings(device_id,rule_id,run_id,profile_id,profile_name,title,severity,status,detail,message,fix,evidence,underlying) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
                      [(device_id, r["id"], run_id, p["id"], p["name"], r["title"], r["severity"], st, d, r["message"], r["fix"], json.dumps(ev), u) for p, r, st, d, ev, u in results])
    return {"run_id": run_id, "skipped": False, "passed": n("pass"), "failed": n("fail"), "exempt": n("exempt")}


def evaluate_all(force: bool = False) -> dict:
    with connect() as c:
        ids = [r["id"] for r in c.execute("SELECT id FROM arch_devices WHERE removed_at IS NULL ORDER BY id")]
    done = {i: evaluate_device(i, force) for i in ids}
    return {"devices": len(ids), "evaluated": sum(1 for v in done.values() if v and not v.get("skipped"))}


# ---------------------------------------------------------------------------------------------
# Read side
# ---------------------------------------------------------------------------------------------
def fleet() -> dict:
    """Everything the Results view needs in one call."""
    evaluate_all()                                   # cheap no-op for devices already checked against this config + these rules
    devices = []
    with connect() as c:
        n_profiles = c.execute("SELECT COUNT(*) FROM arch_compliance_profiles").fetchone()[0]
        for d in c.execute("SELECT id, ip, vendor, role, site FROM arch_devices WHERE removed_at IS NULL ORDER BY id").fetchall():
            ver = c.execute("SELECT id, taken_at, text FROM arch_config_versions WHERE device_id=? ORDER BY id DESC LIMIT 1", (d["id"],)).fetchone()
            bs = c.execute("SELECT last_error FROM arch_backup_status WHERE device_id=?", (d["id"],)).fetchone()
            run = c.execute("SELECT * FROM arch_compliance_runs WHERE device_id=? ORDER BY id DESC LIMIT 1", (d["id"],)).fetchone()
            row = {"id": d["id"], "ip": d["ip"], "role": d["role"] or "", "site": d["site"] or "", "backup_error": bs["last_error"] if bs else None,
                   "config_taken_at": ver["taken_at"] if ver else None, "evaluated_at": None, "family": None, "status": "nodata",
                   "passed": 0, "failed": 0, "unknown": 0, "na": 0, "exempt": 0, "worst": None, "profiles": [], "results": []}
            if ver and run:
                rows = c.execute("SELECT * FROM arch_compliance_findings WHERE device_id=?", (d["id"],)).fetchall()
                ex = {e["rule_id"]: e for e in _exemptions_for(c, d["id"])}
                def info(rid):
                    e = ex.get(rid)
                    return None if not e else dict(id=e["id"], reason=e["reason"], by=e["created_by"], at=e["created_at"], expires_at=e["expires_at"], active=e["active"])
                res = [dict(rule_id=r["rule_id"], profile=r["profile_name"], title=r["title"], severity=r["severity"], status=r["status"], detail=r["detail"] or "",
                            message=r["message"] or "", fix=r["fix"] or "", evidence=json.loads(r["evidence"] or "[]"), underlying=r["underlying"], exemption=info(r["rule_id"])) for r in rows]
                cnt = lambda s: sum(1 for x in res if x["status"] == s)
                fails = [x["severity"] for x in res if x["status"] == "fail"]
                checked = cnt("pass") + cnt("fail") + cnt("unknown")
                row.update(results=res, evaluated_at=run["evaluated_at"], family=family(d["vendor"], ver["text"]), profiles=sorted({x["profile"] for x in res}),
                           passed=cnt("pass"), failed=cnt("fail"), unknown=cnt("unknown"), na=cnt("na"), exempt=cnt("exempt"),
                           worst=max(fails, key=lambda s: SEVERITY_ORDER[s]) if fails else None,
                           status="norules" if checked + cnt("exempt") == 0 else ("noncompliant" if fails else "compliant"))
            devices.append(row)
    return {"profile_count": n_profiles, "devices": devices}


def history(device_id: str, limit: int = 50) -> list[dict]:
    with connect() as c:
        rows = c.execute("SELECT id,version_id,evaluated_at,passed,failed,unknown,na,exempt,worst FROM arch_compliance_runs WHERE device_id=? ORDER BY id DESC LIMIT ?", (device_id, limit)).fetchall()
    return [dict(r) for r in rows]


def export_csv() -> str:
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["device", "ip", "site", "role", "profile", "rule", "severity", "status", "detail", "evidence", "exemption_reason", "exemption_expires", "config_taken_at", "checked_at"])
    for d in fleet()["devices"]:
        if not d["results"]:
            note = "No configuration backup to check" if d["status"] == "nodata" else "No rules apply to this device"
            w.writerow([d["id"], d["ip"], d["site"], d["role"], "", "", "", d["status"], note, "", "", "", d["config_taken_at"] or "", ""])
        for r in d["results"]:
            e = r["exemption"] if r["status"] == "exempt" else None
            w.writerow([d["id"], d["ip"], d["site"], d["role"], r["profile"], r["title"], r["severity"], r["status"], r["detail"],
                        " | ".join(r["evidence"]), e["reason"] if e else "", (e["expires_at"] or "") if e else "", d["config_taken_at"] or "", d["evaluated_at"] or ""])
    return buf.getvalue()


def purge_expired(days: int = 365):
    with connect() as c:
        c.execute("DELETE FROM arch_compliance_runs WHERE datetime(evaluated_at) < datetime('now', ?) "
                  "AND id NOT IN (SELECT run_id FROM arch_compliance_findings)", (f"-{days} days",))


# ---------------------------------------------------------------------------------------------
# Exemptions: a known, justified exception for one device and one rule
# ---------------------------------------------------------------------------------------------
def _clean_expiry(v) -> str | None:
    v = ("" if v is None else str(v)).strip()
    if not v: return None
    try: d = date.fromisoformat(v)
    except ValueError: raise ValueError("Expiry must be a date written as YYYY-MM-DD.")
    if d.isoformat() < _today(): raise ValueError("Expiry date is in the past.")
    return d.isoformat()


def create_exemption(rule_id: int, device_id: str, reason: str, expires_at, actor: str) -> dict:
    """Excuse a device from one rule. Creating one for a pair that already has one replaces it."""
    reason = _text(reason, "Reason", 500, True)
    expires = _clean_expiry(expires_at)
    with connect() as c:
        rule = c.execute("SELECT r.id, r.title, r.enabled, r.profile_id, p.name AS profile_name, p.enabled AS p_enabled, p.all_devices, p.roles, p.devices "
                         "FROM arch_compliance_rules r JOIN arch_compliance_profiles p ON p.id=r.profile_id WHERE r.id=?", (rule_id,)).fetchone()
        dev = c.execute("SELECT id, role FROM arch_devices WHERE id=? AND removed_at IS NULL", (device_id,)).fetchone()
        if not rule: raise KeyError(rule_id)
        if not dev: raise KeyError(device_id)
        prof = dict(all_devices=bool(rule["all_devices"]), roles=json.loads(rule["roles"]), devices=json.loads(rule["devices"]), enabled=bool(rule["p_enabled"]))
        if not (rule["enabled"] and applies(prof, dev)):
            raise ValueError("This rule does not currently apply to this device, so there is nothing to exempt it from.")
        c.execute("INSERT INTO arch_compliance_exemptions(rule_id,device_id,reason,expires_at,created_by,created_at) VALUES(?,?,?,?,?,?) "
                  "ON CONFLICT(rule_id,device_id) DO UPDATE SET reason=excluded.reason, expires_at=excluded.expires_at, created_by=excluded.created_by, created_at=excluded.created_at",
                  (rule_id, device_id, reason, expires, actor, _now()))
        eid = c.execute("SELECT id FROM arch_compliance_exemptions WHERE rule_id=? AND device_id=?", (rule_id, device_id)).fetchone()["id"]
        _event(c, actor, f"exempted {device_id} from rule '{rule['title']}' (profile '{rule['profile_name']}')"
                         f"{' until ' + expires if expires else ''}. Reason: {reason[:160]}")
    evaluate_device(device_id)
    return next(e for e in list_exemptions() if e["id"] == eid)


def delete_exemption(eid: int, actor: str):
    with connect() as c:
        row = c.execute("SELECT e.device_id, r.title FROM arch_compliance_exemptions e JOIN arch_compliance_rules r ON r.id=e.rule_id WHERE e.id=?", (eid,)).fetchone()
        if not row: raise KeyError(eid)
        c.execute("DELETE FROM arch_compliance_exemptions WHERE id=?", (eid,))
        _event(c, actor, f"removed the exemption of {row['device_id']} from rule '{row['title']}'.")
    evaluate_device(row["device_id"])


def list_exemptions() -> list[dict]:
    """All exemptions, with a state: needed (hiding a failure), not_needed (the rule now passes), expired, or idle."""
    out = []
    with connect() as c:
        rows = c.execute("SELECT e.*, r.title, r.severity, p.name AS profile_name FROM arch_compliance_exemptions e "
                         "JOIN arch_compliance_rules r ON r.id=e.rule_id JOIN arch_compliance_profiles p ON p.id=r.profile_id "
                         "JOIN arch_devices d ON d.id=e.device_id AND d.removed_at IS NULL ORDER BY e.device_id, r.title").fetchall()
        today = date.fromisoformat(_today())
        for e in rows:
            f = c.execute("SELECT status, underlying FROM arch_compliance_findings WHERE device_id=? AND rule_id=?", (e["device_id"], e["rule_id"])).fetchone()
            active = not e["expires_at"] or e["expires_at"] >= today.isoformat()
            state = "expired" if not active else ("needed" if f and f["status"] == "exempt" else ("not_needed" if f and f["status"] == "pass" else "idle"))
            days_left = (date.fromisoformat(e["expires_at"]) - today).days if (active and e["expires_at"]) else None
            out.append(dict(id=e["id"], device_id=e["device_id"], rule_id=e["rule_id"], rule_title=e["title"], severity=e["severity"], profile=e["profile_name"],
                            reason=e["reason"], expires_at=e["expires_at"], created_by=e["created_by"], created_at=e["created_at"],
                            active=active, state=state, days_left=days_left, would_be=f["underlying"] if f else None))
    return out


# ---------------------------------------------------------------------------------------------
# Trend: pass rate over time
# ---------------------------------------------------------------------------------------------
def trend(days: int = 30, device_id: str | None = None) -> dict:
    """Pass rate per day for the whole fleet (or one device).

    A run is stored only when something changes (a new config version, a rule or exemption change), so each day shows the
    latest run of every device as of the end of that day, carried forward until the next one. Pass rate is
    passed / (passed + failed + unknown); exempt and not-applicable checks are left out.
    """
    days = max(1, min(int(days), 365))
    end = date.fromisoformat(_today())
    start = end - timedelta(days=days - 1)
    with connect() as c:
        if device_id and not c.execute("SELECT 1 FROM arch_devices WHERE id=? AND removed_at IS NULL", (device_id,)).fetchone(): raise KeyError(device_id)
        q = ("SELECT r.device_id, r.evaluated_at, r.passed, r.failed, r.unknown, r.exempt FROM arch_compliance_runs r "
             "JOIN arch_devices d ON d.id=r.device_id AND d.removed_at IS NULL" + (" WHERE r.device_id=?" if device_id else "") + " ORDER BY r.id")
        runs = c.execute(q, (device_id,) if device_id else ()).fetchall()
        events = c.execute("SELECT ts, text FROM arch_events WHERE category='Compliance' AND ts >= ? ORDER BY id", (start.isoformat(),)).fetchall()
    by_day = defaultdict(list)
    for r in runs: by_day[r["evaluated_at"][:10]].append(r)
    state = {}
    for d in sorted(k for k in by_day if k < start.isoformat()):      # what was already true when the window opens
        for r in by_day[d]: state[r["device_id"]] = r
    points = []
    for i in range(days):
        day = (start + timedelta(days=i)).isoformat()
        for r in by_day.get(day, []): state[r["device_id"]] = r
        p = sum(r["passed"] or 0 for r in state.values()); f = sum(r["failed"] or 0 for r in state.values())
        u = sum(r["unknown"] or 0 for r in state.values()); x = sum(r["exempt"] or 0 for r in state.values())
        checked = p + f + u
        points.append(dict(date=day, passed=p, failed=f, unknown=u, exempt=x, checked=checked,
                           rate=round(100 * p / checked, 1) if checked else None,
                           devices=sum(1 for r in state.values() if (r["passed"] or 0) + (r["failed"] or 0) + (r["unknown"] or 0) > 0)))
    known = [p for p in points if p["rate"] is not None]
    summary = dict(current=known[-1]["rate"] if known else None, first=known[0]["rate"] if known else None,
                   change=round(known[-1]["rate"] - known[0]["rate"], 1) if len(known) > 1 else None)
    return dict(days=days, device_id=device_id, points=points, summary=summary,
                changes=[dict(date=e["ts"][:10], ts=e["ts"], text=e["text"]) for e in events][-60:])
