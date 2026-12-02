from contextlib import asynccontextmanager
from pathlib import Path
import os
from apscheduler.schedulers.background import BackgroundScheduler
from fastapi import BackgroundTasks, FastAPI, Header, HTTPException, Query, Request
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from . import aiops, backup, compliance, configs, db, demo, devices, latency, traffic

def nightly():
    devices.purge_expired()
    latency.purge_expired()


@asynccontextmanager
async def lifespan(app: FastAPI):
    db.init()

    if backup.MODE == "demo" and os.environ.get("ARCH_DEMO_SEED", "1") == "1":
        demo.seed()

    sched = BackgroundScheduler(timezone=backup.TZ_NAME)

    # Automatic configuration backups
    backup_interval = int(
        os.environ.get("ARCH_BACKUP_INTERVAL_MINUTES", "15")
    )

    if backup_interval not in (5, 15, 30, 60):
        raise ValueError(
            "ARCH_BACKUP_INTERVAL_MINUTES must be 5, 15, 30 or 60"
        )

    sched.add_job(
        backup.backup_all,
        "interval",
        minutes=backup_interval,
        id="automatic-config-backup",
        kwargs={"trigger": "Automatic backup"},
        max_instances=1,
        coalesce=True,
        misfire_grace_time=60
    )

    # Nightly device maintenance
    sched.add_job(
        nightly,
        "cron",
        hour=int(os.environ.get("ARCH_BACKUP_HOUR", "2")),
        minute=0,
        id="nightly-cleanup"
    )

    # Automatic SNMP interface monitoring
    sched.add_job(
        devices.poll_due_interfaces,
        "interval",
        seconds=15,
        id="interface-polling",
        max_instances=1,
        coalesce=True,
        misfire_grace_time=30
    )

    # Automatic device health monitoring
    health_interval = int(
        os.environ.get("ARCH_HEALTH_INTERVAL_MINUTES", "5")
    )

    if health_interval < 1 or health_interval > 60:
        raise ValueError(
            "ARCH_HEALTH_INTERVAL_MINUTES must be between 1 and 60"
        )

    sched.add_job(
        devices.poll_all_device_health,
        "interval",
        minutes=health_interval,
        id="automatic-device-health",
        max_instances=1,
        coalesce=True,
        misfire_grace_time=60
    )

    # ICMP latency monitoring is disabled unless explicitly enabled.
    if os.environ.get("ARCH_LATENCY_ENABLED", "0") == "1":
        sched.add_job(
            latency.collect_all,
            "interval",
            seconds=60,
            id="icmp-latency-monitoring",
            max_instances=1,
            coalesce=True,
            misfire_grace_time=30
        )

    sched.start()
    app.state.scheduler = sched

    yield

    app.state.scheduler = None
    sched.shutdown(wait=False)

app = FastAPI(title="ARCH Monitoring Station", lifespan=lifespan)


@app.get("/api/health-monitoring/status")
def health_monitoring_status(request: Request):
    """Return scheduler state without initiating device polling."""
    scheduler = getattr(request.app.state, "scheduler", None)

    if scheduler is None:
        return {
            "running": False,
            "enabled": False,
            "interval_minutes": None,
            "next_run_time": None
        }

    job = scheduler.get_job("automatic-device-health")

    if job is None:
        return {
            "running": scheduler.running,
            "enabled": False,
            "interval_minutes": None,
            "next_run_time": None
        }

    interval_seconds = getattr(job.trigger, "interval", None)

    return {
        "running": scheduler.running,
        "enabled": True,
        "interval_minutes": (
            int(interval_seconds.total_seconds() / 60)
            if interval_seconds else None
        ),
        "next_run_time": (
            job.next_run_time.isoformat()
            if job.next_run_time else None
        )
    }


class BackupReq(BaseModel):
    trigger: str = "Manual backup"       # e.g. "Change detected from syslog" when the Syslog tab calls this

class DeviceIn(BaseModel):
    host: str
    ip: str
    driver: str = "Detect automatically"
    role: str = "Access"
    site: str = ""
    poll_interval: str = "1 minute"
    snmp_version: str = "2c"
    snmp_community: str = ""
    snmp_v3_user: str = ""
    snmp_v3_sec: str = "authPriv"
    snmp_v3_auth: str = "SHA-256"
    snmp_v3_priv: str = "AES-256"
    snmp_v3_key: str = ""
    snmp_v3_privkey: str = ""
    ssh_user: str = ""
    ssh_password: str = ""
    ssh_enable: str = ""

# ---- Devices tab ----
@app.get("/api/devices")
def list_devices(): return devices.list_devices()


@app.get("/api/devices/{device_id}/health")
def get_device_health(device_id: str):
    try:
        return devices.get_device_health(device_id)
    except KeyError:
        raise HTTPException(404, "Unknown device")

@app.post("/api/devices/{device_id}/health/poll")
def poll_device_health(device_id: str):
    result = devices.poll_device_health(device_id)

    if not result.get("ok") and result.get("error") == (
        "Device not found, disabled, or removed."
    ):
        raise HTTPException(404, result["error"])

    return result

@app.get("/api/devices/{device_id}/interfaces")
def get_device_interfaces(device_id: str):
    try:
        return devices.get_interfaces(device_id)
    except KeyError:
        raise HTTPException(404, "Unknown device")

@app.get("/api/devices/{device_id}/interface-monitoring")
def get_device_interface_monitoring(device_id: str):
    try:
        return devices.get_interface_monitoring(device_id)
    except KeyError:
        raise HTTPException(404, "Unknown device")

@app.get("/api/devices/{device_id}/interface-summary")
def get_device_interface_summary(device_id: str):
    try:
        return devices.get_interface_summary(device_id)
    except KeyError:
        raise HTTPException(404, "Unknown device")

@app.get("/api/devices/{device_id}/interfaces/{interface_index}/history")
def get_device_interface_history(
    device_id: str,
    interface_index: int,
    hours: int = Query(default=24, ge=1, le=720)
):
    try:
        return devices.get_interface_history(
            device_id=device_id,
            interface_index=interface_index,
            hours=hours
        )

    except KeyError:
        raise HTTPException(
            status_code=404,
            detail="Device or interface not found"
        )

@app.post("/api/devices/test")
def test_device(body: DeviceIn): return devices.test_connection(body.model_dump())

@app.post("/api/devices", status_code=201)
def add_device(body: DeviceIn, bg: BackgroundTasks, x_arch_user: str = Header("unknown")):
    try:
        dev = devices.add_device(body.model_dump(), x_arch_user)
    except ValueError as e:
        raise HTTPException(422, str(e))
    except FileExistsError as e:
        raise HTTPException(409, str(e))

    # Automatically collect health immediately after device registration.
    # This runs in the background after the API response is returned.
    bg.add_task(devices.poll_device_health, dev["id"])

    # SNMP-only devices do not support configuration backups.
    if dev["driver"] != "snmp_only":
        bg.add_task(backup.backup_device, dev["id"], "Device added")

    return dev

@app.post("/api/devices/{device_id}/test")
def test_existing_device(device_id: str, body: DeviceIn):
    try:
        return devices.test_existing_device_connection(
            device_id, body.model_dump()
        )
    except KeyError:
        raise HTTPException(404, "Unknown device")


@app.put("/api/devices/{device_id}")
def update_device(
    device_id: str,
    body: DeviceIn,
    bg: BackgroundTasks,
    x_arch_user: str = Header("unknown")
):
    try:
        dev = devices.update_device(
            device_id, body.model_dump(), x_arch_user
        )
    except KeyError:
        raise HTTPException(404, "Unknown device")
    except ValueError as e:
        raise HTTPException(422, str(e))
    except FileExistsError as e:
        raise HTTPException(409, str(e))

    # Immediately verify device reachability using the saved credentials.
    bg.add_task(devices.poll_device_health, dev["id"])

    if dev["driver"] != "snmp_only":
        bg.add_task(backup.backup_device, dev["id"], "Device updated")

    return dev


@app.delete("/api/devices/{device_id}")
def remove_device(device_id: str, purge: bool = False, x_arch_user: str = Header("unknown")):
    try: devices.remove_device(device_id, purge, x_arch_user)
    except KeyError: raise HTTPException(404, "Unknown device")
    return {"ok": True}

# ---- Configurations / Config drift tabs ----
@app.get("/api/configs")
def list_configs(): return configs.state()

@app.get("/api/drift")
def list_drift(): return configs.drift_summary()

@app.post("/api/devices/{device_id}/backup")
def run_backup(device_id: str, body: BackupReq | None = None):
    try: return backup.backup_device(device_id, (body or BackupReq()).trigger)
    except KeyError: raise HTTPException(404, "Unknown device")

@app.post("/api/backups/run")
def run_all(): return backup.backup_all("Manual backup")


@app.get("/api/backups/events")
def get_backup_events(
    days: int = Query(default=90, ge=1, le=365)
):
    """Return individual backup attempts for the Backups calendar."""
    with db.connect() as c:
        rows = c.execute(
            """
            SELECT id, ts, level, text
            FROM arch_events
            WHERE category = 'Backup'
              AND datetime(ts) >= datetime('now', ?)
              AND (
                  text LIKE '% successful for %'
                  OR text LIKE '% failed for %'
              )
            ORDER BY ts DESC
            LIMIT 5000
            """,
            (f"-{days} days",)
        ).fetchall()

        device_ids = [
            row["id"] for row in c.execute(
                "SELECT id FROM arch_devices WHERE removed_at IS NULL"
            ).fetchall()
        ]

    events = []
    for row in rows:
        text = row["text"]
        success = " successful for " in text
        marker = " successful for " if success else " failed for "
        message = text.split(marker, 1)[1]
        device_id = next(
            (candidate for candidate in device_ids
             if message.startswith(candidate + ".")
             or message.startswith(candidate + ":")),
            None
        )
        if device_id is None:
            continue

        events.append({
            "id": row["id"],
            "ts": row["ts"],
            "device_id": device_id,
            "status": "success" if success else "failed",
            "level": row["level"],
            "text": text
        })

    return events

# ---- Latency monitoring tab ----
@app.get("/api/latency/status")
def get_latency_status():
    return {
        "enabled": os.environ.get("ARCH_LATENCY_ENABLED", "0") == "1",
        "interval_seconds": 60,
        "probes_per_round": latency.PROBES,
        "probe_timeout_seconds": latency.TIMEOUT,
        "retention_days": latency.RETENTION_DAYS
    }

@app.get("/api/latency/targets")
def get_latency_targets():
    return latency.targets()

@app.get("/api/latency/{device_id}/history")
def get_latency_history(
    device_id: str,
    hours: int = Query(default=24, ge=1, le=168)
):
    try:
        return latency.history(device_id, hours)
    except KeyError:
        raise HTTPException(404, "Unknown device")

@app.post("/api/latency/collect")
def collect_latency_now():
    if os.environ.get("ARCH_LATENCY_ENABLED", "0") != "1":
        raise HTTPException(
            409,
            "ICMP monitoring is disabled. Enable ARCH_LATENCY_ENABLED first."
        )
    return latency.collect_all()

@app.post("/api/devices/{device_id}/baseline")
def accept(device_id: str, x_arch_user: str = Header("unknown")):
    try: return configs.accept_baseline(device_id, x_arch_user)
    except LookupError as e: raise HTTPException(409, str(e))


# ---- Compliance monitoring and policy management ----

def _compliance_error(exc):
    if isinstance(exc, KeyError):
        raise HTTPException(404, f"Not found: {str(exc).strip(chr(39))}")
    if isinstance(exc, ValueError):
        raise HTTPException(422, str(exc))
    raise exc


@app.get("/api/compliance")
def get_compliance_results():
    try:
        return compliance.fleet()
    except (KeyError, ValueError) as e:
        _compliance_error(e)


@app.post("/api/compliance/run")
def run_compliance_checks():
    try:
        return compliance.evaluate_all(force=True)
    except (KeyError, ValueError) as e:
        _compliance_error(e)


@app.get("/api/compliance/export.csv")
def export_compliance_csv():
    from fastapi.responses import Response
    return Response(
        content=compliance.export_csv(),
        media_type="text/csv",
        headers={"Content-Disposition": "attachment; filename=arch-compliance.csv"}
    )


@app.get("/api/compliance/profiles")
def get_compliance_profiles():
    return compliance.list_profiles()


@app.post("/api/compliance/profiles")
def create_compliance_profile(
    data: dict,
    x_arch_user: str = Header("unknown")
):
    try:
        payload = dict(data)
        starter = bool(payload.pop("starter", False))
        return compliance.create_profile(payload, x_arch_user, starter=starter)
    except (KeyError, ValueError) as e:
        _compliance_error(e)


@app.put("/api/compliance/profiles/{profile_id}")
def update_compliance_profile(
    profile_id: int,
    data: dict,
    x_arch_user: str = Header("unknown")
):
    try:
        return compliance.update_profile(profile_id, data, x_arch_user)
    except (KeyError, ValueError) as e:
        _compliance_error(e)


@app.delete("/api/compliance/profiles/{profile_id}")
def delete_compliance_profile(
    profile_id: int,
    x_arch_user: str = Header("unknown")
):
    try:
        compliance.delete_profile(profile_id, x_arch_user)
        return {"ok": True}
    except (KeyError, ValueError) as e:
        _compliance_error(e)


@app.get("/api/compliance/templates")
def get_compliance_templates():
    return compliance.TEMPLATES


@app.post("/api/compliance/profiles/{profile_id}/rules")
def add_compliance_rule(
    profile_id: int,
    data: dict,
    x_arch_user: str = Header("unknown")
):
    try:
        return compliance.add_rule(profile_id, data, x_arch_user)
    except (KeyError, ValueError) as e:
        _compliance_error(e)


@app.post("/api/compliance/profiles/{profile_id}/templates")
def add_compliance_templates(
    profile_id: int,
    data: dict,
    x_arch_user: str = Header("unknown")
):
    try:
        ids = data.get("ids", [])
        if not isinstance(ids, list):
            raise ValueError("Template ids must be supplied as a list.")
        return compliance.add_templates(profile_id, ids, x_arch_user)
    except (KeyError, ValueError) as e:
        _compliance_error(e)


@app.put("/api/compliance/rules/{rule_id}")
def update_compliance_rule(
    rule_id: int,
    data: dict,
    x_arch_user: str = Header("unknown")
):
    try:
        return compliance.update_rule(rule_id, data, x_arch_user)
    except (KeyError, ValueError) as e:
        _compliance_error(e)


@app.delete("/api/compliance/rules/{rule_id}")
def delete_compliance_rule(
    rule_id: int,
    x_arch_user: str = Header("unknown")
):
    try:
        return compliance.delete_rule(rule_id, x_arch_user)
    except (KeyError, ValueError) as e:
        _compliance_error(e)


@app.post("/api/compliance/rules/test")
def test_compliance_rule(data: dict):
    try:
        rule = data.get("rule")
        device_id = data.get("device_id")
        if not isinstance(rule, dict) or not device_id:
            raise ValueError("A rule and device_id are required.")
        return compliance.test_rule(rule, str(device_id))
    except (KeyError, ValueError) as e:
        _compliance_error(e)


@app.get("/api/compliance/exemptions")
def get_compliance_exemptions():
    return compliance.list_exemptions()


@app.post("/api/compliance/exemptions")
def create_compliance_exemption(
    data: dict,
    x_arch_user: str = Header("unknown")
):
    try:
        return compliance.create_exemption(
            rule_id=int(data["rule_id"]),
            device_id=str(data["device_id"]),
            reason=data.get("reason", ""),
            expires_at=data.get("expires_at"),
            actor=x_arch_user
        )
    except KeyError as e:
        if str(e).strip(chr(39)) in ("rule_id", "device_id"):
            raise HTTPException(422, f"Missing required field: {str(e).strip(chr(39))}")
        _compliance_error(e)
    except (ValueError, TypeError) as e:
        _compliance_error(e)


@app.delete("/api/compliance/exemptions/{exemption_id}")
def delete_compliance_exemption(
    exemption_id: int,
    x_arch_user: str = Header("unknown")
):
    try:
        compliance.delete_exemption(exemption_id, x_arch_user)
        return {"ok": True}
    except (KeyError, ValueError) as e:
        _compliance_error(e)


@app.get("/api/compliance/trend")
def get_compliance_trend(
    days: int = Query(default=30, ge=1, le=365),
    device_id: str | None = None
):
    try:
        return compliance.trend(days, device_id)
    except (KeyError, ValueError) as e:
        _compliance_error(e)


# Frontend last, so /api/* wins.

# ---- Traffic Analysis API ----
@app.get("/api/traffic/status")
def get_traffic_status():
    try:
        return traffic.database_status()
    except (traffic.psycopg2.Error, RuntimeError, OSError):
        raise HTTPException(
            503,
            "Traffic flow database is unavailable. Check ARCH traffic database connectivity."
        )


@app.get("/api/traffic/summary")
def get_traffic_summary(
    hours: int = Query(default=24, ge=1, le=720)
):
    try:
        return traffic.traffic_summary(hours)
    except (traffic.psycopg2.Error, RuntimeError, OSError):
        raise HTTPException(
            503,
            "Traffic flow database is unavailable. Check ARCH traffic database connectivity."
        )


@app.get("/api/traffic/dashboard")
def get_traffic_dashboard(
    hours: int = Query(default=24, ge=1, le=720),
    limit: int = Query(default=10, ge=1, le=50),
    flow_limit: int = Query(default=100, ge=1, le=200),
    offset: int = Query(default=0, ge=0, le=1000000)
):
    try:
        return traffic.traffic_dashboard(
            hours=hours,
            limit=limit,
            flow_limit=flow_limit,
            offset=offset
        )
    except (traffic.psycopg2.Error, RuntimeError, OSError):
        raise HTTPException(
            503,
            "Traffic flow database is unavailable. Check ARCH traffic database connectivity."
        )


app.include_router(aiops.router)

app.mount("/", StaticFiles(directory=Path(__file__).resolve().parents[2] / "frontend", html=True), name="ui")
