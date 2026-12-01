"""Read-only PostgreSQL flow accounting access for ARCH Traffic Analysis."""

import os
from pathlib import Path

import psycopg2
from psycopg2.extras import RealDictCursor


PG_HOST = os.environ.get("ARCH_TRAFFIC_PGHOST", "127.0.0.1")
PG_PORT = int(os.environ.get("ARCH_TRAFFIC_PGPORT", "5432"))
PG_DATABASE = os.environ.get("ARCH_TRAFFIC_PGDATABASE", "arch_flows")
PG_USER = os.environ.get("ARCH_TRAFFIC_PGUSER", "arch_flow_app")
PG_PASSFILE = os.environ.get(
    "ARCH_TRAFFIC_PGPASS",
    "/home/netadmin/.config/arch/traffic.pgpass"
)

CONNECT_TIMEOUT = 5


def connect():
    """Open a read-only connection to the flow database."""
    if not Path(PG_PASSFILE).is_file():
        raise RuntimeError("ARCH traffic database credential file is missing.")

    return psycopg2.connect(
        host=PG_HOST,
        port=PG_PORT,
        dbname=PG_DATABASE,
        user=PG_USER,
        passfile=PG_PASSFILE,
        connect_timeout=CONNECT_TIMEOUT,
        application_name="ARCH-Traffic-API",
        options="-c default_transaction_read_only=on"
    )


def database_status():
    """Return flow database connectivity and actual record availability."""
    conn = connect()

    try:
        with conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute("""
                SELECT
                    current_database() AS database,
                    current_user AS database_user,
                    current_setting('transaction_read_only') AS read_only,
                    COUNT(*) AS records,
                    COALESCE(SUM(bytes), 0) AS total_bytes,
                    COALESCE(SUM(packets), 0) AS total_packets,
                    COALESCE(SUM(flows), 0) AS total_flows,
                    MAX(stamp_inserted) AS latest_record
                FROM flow.acct_v9
            """)
            row = dict(cur.fetchone())

        return {
            "connected": True,
            "database": row["database"],
            "database_user": row["database_user"],
            "read_only": row["read_only"] == "on",
            "records": int(row["records"]),
            "total_bytes": int(row["total_bytes"]),
            "total_packets": int(row["total_packets"]),
            "total_flows": int(row["total_flows"]),
            "latest_record": (
                row["latest_record"].isoformat()
                if row["latest_record"] else None
            )
        }
    finally:
        conn.close()


def traffic_summary(hours=24):
    """Return actual flow totals for the requested time window."""
    conn = connect()

    try:
        with conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute("""
                SELECT
                    COUNT(*) AS records,
                    COALESCE(SUM(bytes), 0) AS total_bytes,
                    COALESCE(SUM(packets), 0) AS total_packets,
                    COALESCE(SUM(flows), 0) AS total_flows,
                    COUNT(DISTINCT ip_src) AS unique_sources,
                    COUNT(DISTINCT ip_dst) AS unique_destinations,
                    MIN(stamp_inserted) AS first_record,
                    MAX(stamp_inserted) AS latest_record
                FROM flow.acct_v9
                WHERE stamp_inserted >= (CURRENT_TIMESTAMP AT TIME ZONE current_setting('TimeZone')) - (%s * INTERVAL '1 hour')
                  AND stamp_inserted <= (CURRENT_TIMESTAMP AT TIME ZONE current_setting('TimeZone'))
            """, (hours,))

            row = dict(cur.fetchone())

        return {
            "period_hours": hours,
            "records": int(row["records"]),
            "total_bytes": int(row["total_bytes"]),
            "total_packets": int(row["total_packets"]),
            "total_flows": int(row["total_flows"]),
            "unique_sources": int(row["unique_sources"]),
            "unique_destinations": int(row["unique_destinations"]),
            "first_record": (
                row["first_record"].isoformat()
                if row["first_record"] else None
            ),
            "latest_record": (
                row["latest_record"].isoformat()
                if row["latest_record"] else None
            ),
            "directional_traffic": {
                "inbound_bytes": None,
                "outbound_bytes": None,
                "available": False,
                "reason": "Flow records do not currently identify network direction."
            }
        }
    finally:
        conn.close()


# Common read-only dashboard aggregation.
PORT_LABELS = {
    20: "FTP Data",
    21: "FTP",
    22: "SSH",
    23: "Telnet",
    25: "SMTP",
    53: "DNS",
    67: "DHCP",
    68: "DHCP",
    80: "HTTP",
    110: "POP3",
    123: "NTP",
    143: "IMAP",
    161: "SNMP",
    162: "SNMP Trap",
    179: "BGP",
    443: "HTTPS",
    465: "SMTPS",
    514: "Syslog",
    587: "Mail Submission",
    636: "LDAPS",
    993: "IMAPS",
    995: "POP3S",
    1812: "RADIUS",
    1813: "RADIUS Accounting",
    3306: "MySQL",
    3389: "RDP",
    5432: "PostgreSQL",
    8080: "HTTP Alternate",
    8443: "HTTPS Alternate"
}


def _iso(value):
    return value.isoformat() if value is not None else None


def _records(rows):
    """Convert PostgreSQL result rows into JSON-friendly dictionaries."""
    result = []
    for row in rows:
        item = dict(row)
        for key, value in item.items():
            if hasattr(value, "isoformat"):
                item[key] = value.isoformat()
            elif value is not None and key in ("ip_src", "ip_dst"):
                item[key] = str(value)
            elif key in ("bytes", "packets", "flows", "records"):
                item[key] = int(value)
        result.append(item)
    return result


def traffic_dashboard(hours=24, limit=10, flow_limit=100, offset=0):
    """Return live flow aggregates and recent records from PostgreSQL."""
    if not 1 <= hours <= 720:
        raise ValueError("hours must be between 1 and 720")
    if not 1 <= limit <= 50:
        raise ValueError("limit must be between 1 and 50")
    if not 1 <= flow_limit <= 200:
        raise ValueError("flow_limit must be between 1 and 200")
    if not 0 <= offset <= 1000000:
        raise ValueError("offset is outside the allowed range")

    # stamp_inserted is timestamp without time zone. Compare it against
    # PostgreSQL's current local wall clock, using the session timezone.
    time_filter = """
        stamp_inserted >=
            (CURRENT_TIMESTAMP AT TIME ZONE current_setting('TimeZone'))
            - (%s * INTERVAL '1 hour')
        AND stamp_inserted <=
            (CURRENT_TIMESTAMP AT TIME ZONE current_setting('TimeZone'))
    """

    # Choose a bucket size appropriate to the selected time window.
    bucket_interval = (
        "5 minutes" if hours <= 1 else
        "15 minutes" if hours <= 6 else
        "1 hour" if hours <= 24 else
        "6 hours"
    )

    conn = connect()

    try:
        with conn.cursor(cursor_factory=RealDictCursor) as cur:
            # Summary totals.
            cur.execute(f"""
                SELECT
                    COUNT(*) AS records,
                    COALESCE(SUM(bytes), 0) AS total_bytes,
                    COALESCE(SUM(packets), 0) AS total_packets,
                    COALESCE(SUM(flows), 0) AS total_flows,
                    COUNT(DISTINCT ip_src) AS unique_sources,
                    COUNT(DISTINCT ip_dst) AS unique_destinations,
                    MIN(stamp_inserted) AS first_record,
                    MAX(stamp_inserted) AS latest_record
                FROM flow.acct_v9
                WHERE {time_filter}
            """, (hours,))
            summary = dict(cur.fetchone())

            # Actual time buckets only. No synthetic empty buckets.
            cur.execute(f"""
                SELECT
                    date_bin(
                        %s::interval,
                        stamp_inserted,
                        TIMESTAMP '2000-01-01'
                    ) AS bucket,
                    SUM(bytes) AS bytes,
                    SUM(packets) AS packets,
                    SUM(flows) AS flows
                FROM flow.acct_v9
                WHERE {time_filter}
                GROUP BY bucket
                ORDER BY bucket
            """, (bucket_interval, hours))
            trends = [
                {
                    "timestamp": _iso(row["bucket"]),
                    "bytes": int(row["bytes"]),
                    "packets": int(row["packets"]),
                    "flows": int(row["flows"])
                }
                for row in cur.fetchall()
            ]

            # Protocol distribution, using the actual protocol mapping table.
            cur.execute(f"""
                SELECT
                    a.ip_proto AS protocol_number,
                    COALESCE(
                        NULLIF(BTRIM(p.description), ''),
                        'IP protocol ' || a.ip_proto::text
                    ) AS protocol,
                    SUM(a.bytes) AS bytes,
                    SUM(a.packets) AS packets,
                    SUM(a.flows) AS flows
                FROM flow.acct_v9 a
                LEFT JOIN flow.proto p ON p.num = a.ip_proto
                WHERE {time_filter.replace('stamp_inserted', 'a.stamp_inserted')}
                GROUP BY a.ip_proto, p.description
                ORDER BY SUM(a.bytes) DESC
                LIMIT %s
            """, (hours, limit))
            protocols = _records(cur.fetchall())

            # Source IP talkers.
            cur.execute(f"""
                SELECT
                    ip_src::text AS ip_src,
                    SUM(bytes) AS bytes,
                    SUM(packets) AS packets,
                    SUM(flows) AS flows,
                    COUNT(DISTINCT ip_dst) AS unique_destinations
                FROM flow.acct_v9
                WHERE {time_filter}
                GROUP BY ip_src
                ORDER BY SUM(bytes) DESC
                LIMIT %s
            """, (hours, limit))
            talkers = _records(cur.fetchall())

            # Destination IPs.
            cur.execute(f"""
                SELECT
                    ip_dst::text AS ip_dst,
                    SUM(bytes) AS bytes,
                    SUM(packets) AS packets,
                    SUM(flows) AS flows,
                    COUNT(DISTINCT ip_src) AS unique_sources
                FROM flow.acct_v9
                WHERE {time_filter}
                GROUP BY ip_dst
                ORDER BY SUM(bytes) DESC
                LIMIT %s
            """, (hours, limit))
            destinations = _records(cur.fetchall())

            # Destination port and protocol are only service indicators.
            # The displayed application name is inferred from the port.
            cur.execute(f"""
                SELECT
                    ip_proto AS protocol_number,
                    port_dst AS destination_port,
                    SUM(bytes) AS bytes,
                    SUM(packets) AS packets,
                    SUM(flows) AS flows
                FROM flow.acct_v9
                WHERE {time_filter}
                GROUP BY ip_proto, port_dst
                ORDER BY SUM(bytes) DESC
                LIMIT %s
            """, (hours, limit))
            applications = _records(cur.fetchall())

            for item in applications:
                port = item["destination_port"]
                item["application"] = PORT_LABELS.get(
                    port, f"Port {port}"
                )
                item["identification"] = "Inferred from destination port"

            # Largest source/destination/protocol/port combinations.
            cur.execute(f"""
                SELECT
                    ip_src::text AS ip_src,
                    ip_dst::text AS ip_dst,
                    ip_proto AS protocol_number,
                    port_dst AS destination_port,
                    SUM(bytes) AS bytes,
                    SUM(packets) AS packets,
                    SUM(flows) AS flows
                FROM flow.acct_v9
                WHERE {time_filter}
                GROUP BY ip_src, ip_dst, ip_proto, port_dst
                ORDER BY SUM(bytes) DESC
                LIMIT %s
            """, (hours, limit))
            leaders = _records(cur.fetchall())

            # Newest stored accounting records.
            cur.execute(f"""
                SELECT
                    stamp_inserted,
                    ip_src::text AS ip_src,
                    ip_dst::text AS ip_dst,
                    ip_proto AS protocol_number,
                    port_src AS source_port,
                    port_dst AS destination_port,
                    packets,
                    bytes,
                    flows,
                    vlan,
                    tag
                FROM flow.acct_v9
                WHERE {time_filter}
                ORDER BY stamp_inserted DESC
                LIMIT %s OFFSET %s
            """, (hours, flow_limit, offset))
            flow_rows = _records(cur.fetchall())

        return {
            "period_hours": hours,
            "summary": {
                "records": int(summary["records"]),
                "total_bytes": int(summary["total_bytes"]),
                "total_packets": int(summary["total_packets"]),
                "total_flows": int(summary["total_flows"]),
                "unique_sources": int(summary["unique_sources"]),
                "unique_destinations": int(summary["unique_destinations"]),
                "first_record": _iso(summary["first_record"]),
                "latest_record": _iso(summary["latest_record"]),
                "directional_traffic": {
                    "inbound_bytes": None,
                    "outbound_bytes": None,
                    "available": False,
                    "reason": (
                        "Flow records do not currently identify "
                        "network direction."
                    )
                }
            },
            "trends": trends,
            "protocols": protocols,
            "talkers": talkers,
            "destinations": destinations,
            "applications": applications,
            "leaders": leaders,
            "flows": flow_rows,
            "pagination": {
                "limit": flow_limit,
                "offset": offset,
                "returned": len(flow_rows)
            }
        }
    finally:
        conn.close()
