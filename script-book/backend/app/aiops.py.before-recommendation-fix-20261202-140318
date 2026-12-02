from datetime import datetime, timezone, timedelta
import re
from fastapi import APIRouter, Query

from . import db

router = APIRouter(prefix="/api/aiops", tags=["AIOps"])

HEALTH_STALE_SECONDS = 15 * 60


def _parse_time(value):
    if not value:
        return None

    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00"))
    except (TypeError, ValueError):
        return None


def _age_seconds(value, now):
    timestamp = _parse_time(value)
    if timestamp is None:
        return None

    if timestamp.tzinfo is None:
        timestamp = timestamp.replace(tzinfo=timezone.utc)

    return max(0, int((now - timestamp).total_seconds()))


def _overview():
    now = datetime.now(timezone.utc)

    with db.connect() as con:
        # Registered devices and their most recent health samples.
        devices = con.execute("""
            SELECT
                d.id, d.ip, d.vendor, d.role, d.site, d.enabled,
                h.collected_at, h.reachable, h.sys_name, h.sys_descr,
                h.uptime_ticks, h.cpu_percent, h.cpu_5s, h.cpu_30s,
                h.ports_total, h.ports_up, h.ports_down, h.last_error
            FROM arch_devices d
            LEFT JOIN arch_device_health h
              ON h.id = (
                  SELECT MAX(h2.id)
                  FROM arch_device_health h2
                  WHERE h2.device_id = d.id
              )
            WHERE d.removed_at IS NULL
            ORDER BY d.id
        """).fetchall()

        device_results = []
        for row in devices:
            item = dict(row)
            age = _age_seconds(item.get("collected_at"), now)

            if not item["enabled"]:
                status = "disabled"
            elif item["collected_at"] is None:
                status = "unknown"
            elif age is None or age > HEALTH_STALE_SECONDS:
                status = "stale"
            elif not item["reachable"]:
                status = "unreachable"
            else:
                status = "online"

            item["status"] = status
            item["health_age_seconds"] = age

            cpu = item.get("cpu_percent")
            if status == "online" and cpu is not None:
                if cpu >= 95:
                    item["cpu_status"] = "critical"
                elif cpu >= 80:
                    item["cpu_status"] = "warning"
                else:
                    item["cpu_status"] = "normal"
            else:
                item["cpu_status"] = "unknown"

            device_results.append(item)

        # Recent events. Severity values are preserved from ARCH.
        events = [
            dict(row) for row in con.execute("""
                SELECT id, ts, category, level, text
                FROM arch_events
                ORDER BY id DESC
                LIMIT 20
            """).fetchall()
        ]

        # Current interface operational state.
        interface_rows = con.execute("""
            SELECT
                device_id,
                COUNT(*) AS total,
                SUM(CASE
                    WHEN admin_status = 1 AND oper_status = 1
                    THEN 1 ELSE 0 END) AS up_count,
                SUM(CASE
                    WHEN admin_status = 1 AND oper_status = 2
                    THEN 1 ELSE 0 END) AS down_count,
                SUM(CASE
                    WHEN admin_status = 2
                    THEN 1 ELSE 0 END) AS administratively_down
            FROM arch_interfaces
            GROUP BY device_id
        """).fetchall()

        interface_summary = {
            row["device_id"]: dict(row) for row in interface_rows
        }

        # Compare the two latest samples per interface.
        # This avoids treating lifetime cumulative errors as new faults.
        stats_rows = con.execute("""
            WITH ranked AS (
                SELECT
                    s.*,
                    ROW_NUMBER() OVER (
                        PARTITION BY s.device_id, s.interface_index
                        ORDER BY s.id DESC
                    ) AS sample_rank
                FROM arch_interface_stats s
            )
            SELECT
                latest.device_id,
                latest.interface_index,
                i.name,
                latest.collected_at,
                latest.in_errors,
                latest.out_errors,
                latest.in_mbps,
                latest.out_mbps,
                previous.in_errors AS previous_in_errors,
                previous.out_errors AS previous_out_errors,
                previous.collected_at AS previous_collected_at
            FROM ranked latest
            LEFT JOIN ranked previous
              ON previous.device_id = latest.device_id
             AND previous.interface_index = latest.interface_index
             AND previous.sample_rank = 2
            LEFT JOIN arch_interfaces i
              ON i.device_id = latest.device_id
             AND i.interface_index = latest.interface_index
            WHERE latest.sample_rank = 1
        """).fetchall()

        error_interfaces = []
        for row in stats_rows:
            current_in = row["in_errors"] or 0
            current_out = row["out_errors"] or 0
            previous_in = row["previous_in_errors"]
            previous_out = row["previous_out_errors"]

            # No previous sample means there is no reliable delta yet.
            if previous_in is None or previous_out is None:
                continue

            # A counter reset is reported separately from a normal increase.
            reset = (
                current_in < previous_in or
                current_out < previous_out
            )

            if reset:
                delta_in = current_in
                delta_out = current_out
            else:
                delta_in = current_in - previous_in
                delta_out = current_out - previous_out

            delta_total = delta_in + delta_out

            if delta_total > 0:
                error_interfaces.append({
                    "device_id": row["device_id"],
                    "interface_index": row["interface_index"],
                    "name": row["name"],
                    "collected_at": row["collected_at"],
                    "previous_collected_at": row["previous_collected_at"],
                    "in_errors": current_in,
                    "out_errors": current_out,
                    "new_in_errors": delta_in,
                    "new_out_errors": delta_out,
                    "new_total_errors": delta_total,
                    "counter_reset": reset,
                    "in_mbps": row["in_mbps"],
                    "out_mbps": row["out_mbps"],
                })

        error_interfaces.sort(
            key=lambda item: item["new_total_errors"],
            reverse=True
        )

        # Latency data availability.
        latency_count = con.execute("""
            SELECT COUNT(*) FROM arch_latency_stats
        """).fetchone()[0]

        # Event severity distribution.
        severity_rows = con.execute("""
            SELECT level, COUNT(*) AS total
            FROM arch_events
            GROUP BY level
        """).fetchall()

    severity = {
        row["level"]: row["total"] for row in severity_rows
    }

    counts = {
        "devices": len(device_results),
        "online": sum(d["status"] == "online" for d in device_results),
        "unreachable": sum(d["status"] == "unreachable" for d in device_results),
        "stale": sum(d["status"] == "stale" for d in device_results),
        "unknown": sum(d["status"] == "unknown" for d in device_results),
        "disabled": sum(d["status"] == "disabled" for d in device_results),
        "critical_events": severity.get("crit", 0),
        "warning_events": severity.get("warn", 0),
        "interfaces_with_new_errors": len(error_interfaces),
    }

    return {
        "generated_at": now.isoformat(),
        "read_only": True,
        "health_stale_after_seconds": HEALTH_STALE_SECONDS,
        "summary": counts,
        "devices": device_results,
        "interface_summary": interface_summary,
        "interfaces_with_new_errors": error_interfaces[:20],
        "recent_events": events,
        "event_severity": severity,
        "latency": {
            "available": latency_count > 0,
            "records": latency_count,
            "message": (
                "Latency history available."
                if latency_count else
                "No latency history is currently recorded."
            ),
        },
        "data_notes": [
            "Device health is marked stale when its latest sample is older than 15 minutes.",
            "Interface error increases are calculated from the two latest samples.",
            "Interface operational-down counts do not automatically indicate faults.",
            "Event severity totals cover all retained events, not just the latest 24 hours.",
        ],
    }


@router.get("/overview")
def get_overview():
    """Read-only network overview assembled from existing ARCH records."""
    return _overview()


@router.get("/investigate")
def investigate(q: str = Query(min_length=2, max_length=300)):
    """Deterministic, device-aware and time-aware read-only investigation."""
    data = _overview()
    query = q.strip()
    lowered = query.lower()
    now = datetime.now(timezone.utc)

    devices = data["devices"]
    summary = data["summary"]

    # Identify a specific registered device by ID, system name or IP.
    selected_device = None

    for device in devices:
        identifiers = (
            device.get("id"),
            device.get("sys_name"),
            device.get("ip"),
        )

        if any(
            value and str(value).lower() in lowered
            for value in identifiers
        ):
            selected_device = device
            break

    device_id = selected_device["id"] if selected_device else None

    # Determine the requested event time window.
    time_window = None
    cutoff = None

    if "today" in lowered:
        midnight = now.replace(
            hour=0, minute=0, second=0, microsecond=0
        )
        cutoff = midnight
        time_window = "today (UTC)"
    else:
        match = re.search(
            r"last\s+(\d+)\s*(hours?|hrs?|h|days?|d|minutes?|mins?|m)",
            lowered
        )

        if match:
            amount = int(match.group(1))
            unit = match.group(2)

            if unit.startswith(("h",)):
                delta = timedelta(hours=amount)
                label = f"last {amount} hour(s)"
            elif unit.startswith(("d",)):
                delta = timedelta(days=amount)
                label = f"last {amount} day(s)"
            else:
                delta = timedelta(minutes=amount)
                label = f"last {amount} minute(s)"

            cutoff = now - delta
            time_window = label
        elif "last hour" in lowered or "past hour" in lowered:
            cutoff = now - timedelta(hours=1)
            time_window = "last 1 hour"
        elif "last 24 hours" in lowered or "past 24 hours" in lowered:
            cutoff = now - timedelta(hours=24)
            time_window = "last 24 hours"
        elif "last 7 days" in lowered or "past 7 days" in lowered:
            cutoff = now - timedelta(days=7)
            time_window = "last 7 days"

    # Identify investigation categories.
    device_intent = (
        selected_device is not None
        or any(word in lowered for word in (
            "device", "switch", "offline", "reachable",
            "health", "problem", "cpu"
        ))
    )

    interface_intent = any(word in lowered for word in (
        "interface", "error", "crc", "packet", "port"
    ))

    event_intent = any(word in lowered for word in (
        "event", "backup", "critical", "warning", "alert",
        "failure", "failed", "incident"
    )) or cutoff is not None

    critical_only = any(word in lowered for word in (
        "critical", "crit"
    ))

    warning_only = "warning" in lowered or "warnings" in lowered

    backup_only = "backup" in lowered

    failure_only = any(word in lowered for word in (
        "failure", "failures", "failed", "failure(s)"
    ))

    evidence = []
    recommendations = []

    # Device-specific or network-wide health investigation.
    if device_intent:
        target_devices = (
            [selected_device] if selected_device else devices
        )

        for device in target_devices:
            evidence.append({
                "type": "device",
                "device": device["id"],
                "ip": device.get("ip"),
                "status": device["status"],
                "last_health": device.get("collected_at"),
                "health_age_seconds": device.get("health_age_seconds"),
                "cpu_percent": device.get("cpu_percent"),
                "cpu_status": device.get("cpu_status"),
                "last_error": device.get("last_error"),
            })

        if selected_device:
            recommendations.append(
                f"Check the latest health sample and monitoring status for {device_id}."
            )
        else:
            recommendations.append(
                "Check the latest health timestamp before treating missing or old data as an outage."
            )

    # Interface error investigation.
    if interface_intent:
        error_interfaces = data["interfaces_with_new_errors"]

        if device_id:
            error_interfaces = [
                item for item in error_interfaces
                if item["device_id"] == device_id
            ]

        for item in error_interfaces[:10]:
            evidence.append({
                "type": "interface_error_delta",
                **item
            })

        if not error_interfaces:
            evidence.append({
                "type": "interface_summary",
                "device": device_id,
                "message": (
                    f"No positive interface error-counter increases were found "
                    f"for {device_id} between its latest two samples."
                    if device_id else
                    "No positive interface error-counter increases were found between the latest two samples."
                ),
            })

        if error_interfaces:
            recommendations.append(
                "Inspect the affected interface, cabling, transceiver and connected peer before taking corrective action."
            )

    # Query retained events directly rather than relying on the overview's
    # latest-20 event limit.
    if event_intent:
        with db.connect() as con:
            rows = con.execute("""
                SELECT id, ts, category, level, text
                FROM arch_events
                ORDER BY id DESC
            """).fetchall()

        matching_events = []

        for row in rows:
            event = dict(row)
            event_time = _parse_time(event.get("ts"))

            if cutoff is not None:
                if event_time is None:
                    continue

                if event_time.tzinfo is None:
                    event_time = event_time.replace(tzinfo=timezone.utc)

                if event_time < cutoff:
                    continue

            level = (event.get("level") or "").lower()
            category = (event.get("category") or "").lower()
            text = (event.get("text") or "").lower()

            if critical_only and level != "crit":
                continue

            if warning_only and level != "warn":
                continue

            if backup_only and "backup" not in category:
                continue

            if failure_only and not any(
                word in text for word in (
                    "fail", "failed", "failure", "error"
                )
            ):
                continue

            # When a switch is specified, only include events whose text
            # explicitly references that switch.
            if device_id and device_id.lower() not in text:
                continue

            matching_events.append(event)

        for event in matching_events[:30]:
            evidence.append({
                "type": "event",
                **event
            })

        if not matching_events:
            filters = []
            if critical_only:
                filters.append("critical")
            if warning_only:
                filters.append("warning")
            if backup_only:
                filters.append("backup")
            if failure_only:
                filters.append("failure")
            if device_id:
                filters.append(device_id)

            description = " ".join(filters) or "matching"

            evidence.append({
                "type": "event_summary",
                "message": (
                    f"No {description} events were found"
                    + (f" in the {time_window}" if time_window else "")
                    + "."
                ),
            })

        if matching_events:
            if backup_only and failure_only:
                recommendations.append(
                    "Review the matching backup failure messages and timestamps. "
                    "Verify the affected devices' backup access and credentials."
                )
            elif critical_only:
                recommendations.append(
                    "Review the matching critical events and investigate their underlying causes."
                )
            elif warning_only:
                recommendations.append(
                    "Review the matching warning events and determine whether follow-up is required."
                )
            else:
                recommendations.append(
                    "Review the matching event messages and timestamps to determine whether action is required."
                )

    # Provide a useful default response when no specific category matched.
    if not evidence:
        evidence.append({
            "type": "network_summary",
            "summary": summary,
            "message": "This is a read-only summary of currently stored ARCH monitoring data.",
        })

    if selected_device:
        device_status = selected_device["status"]
        answer = (
            f'{device_id} ({selected_device.get("ip")}) is currently '
            f'{device_status}. '
            f'Its latest health sample was '
            f'{selected_device.get("collected_at") or "not recorded"}.'
        )
    else:
        answer = (
            f'ARCH currently has {summary["devices"]} registered devices: '
            f'{summary["online"]} online, {summary["unreachable"]} unreachable, '
            f'{summary["stale"]} stale and {summary["unknown"]} with unknown health. '
            f'{summary["interfaces_with_new_errors"]} interfaces show an increase '
            f'in error counters between their latest two samples.'
        )

    if time_window:
        answer += f" Event analysis covers the {time_window}."

    return {
        "query": query,
        "generated_at": data["generated_at"],
        "read_only": True,
        "answer": answer,
        "evidence": evidence,
        "recommendations": recommendations,
        "scope": {
            "device": device_id,
            "time_window": time_window or "latest retained records",
            "event_filters": {
                "critical_only": critical_only,
                "warning_only": warning_only,
                "backup_only": backup_only,
                "failure_only": failure_only,
            },
        },
        "limitations": [
            "This investigation engine uses deterministic rules, not a language model.",
            "Only information stored in ARCH is considered.",
            "Device-specific event matching requires the device name to appear in the event text.",
            "Interface error increases are based on the two latest stored samples.",
            "No device configuration or state is changed.",
        ],
    }

