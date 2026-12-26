import json
import re
import http.client
from pathlib import Path

KEY_FILE = Path.home() / ".config/cafe88/kitchen-api-key"

ALLOWED_FIELDS = {
    "order_id", "table", "items_text", "note",
    "status", "created_at", "updated_at",
    "estimated_ready_at"
}

ACTIVE_STATUSES = {"New", "Preparing", "Ready"}


class BackendError(Exception):
    pass


def fetch_orders():
    key = KEY_FILE.read_text().strip()

    if not re.fullmatch(r"[a-fA-F0-9]{64}", key):
        raise BackendError("Invalid backend configuration")

    conn = http.client.HTTPConnection(
        "127.0.0.1", 5678, timeout=45
    )

    try:
        conn.request("GET", "/webhook/kitchen-orders", headers={
            "X-Kitchen-Key": key,
            "Accept": "application/json"
        })

        response = conn.getresponse()
        raw = response.read(1048577)

        if response.status != 200:
            raise BackendError("Kitchen backend unavailable")

        if len(raw) > 1048576 or key.encode() in raw:
            raise BackendError("Invalid backend response")

        data = json.loads(raw)

        if (
            not isinstance(data, dict)
            or data.get("success") is not True
            or data.get("restaurant_id") != "cafe88"
            or not isinstance(data.get("orders"), list)
        ):
            raise BackendError("Invalid kitchen data")

        orders = []
        seen = set()
        counts = {"new": 0, "preparing": 0, "ready": 0}

        for row in data["orders"]:
            if not isinstance(row, dict):
                raise BackendError("Invalid order record")

            order_id = row.get("order_id")
            table = row.get("table")
            status = row.get("status")

            if (
                not isinstance(order_id, str)
                or not re.fullmatch(r"C88-[A-Za-z0-9_-]{16,100}", order_id)
                or order_id in seen
                or not isinstance(table, str)
                or not re.fullmatch(r"T[0-9]{2}", table)
                or not isinstance(status, str)
                or status not in ACTIVE_STATUSES
                or not isinstance(row.get("items_text"), str)
            ):
                raise BackendError("Invalid order record")

            seen.add(order_id)

            safe_order = {
                field: row[field]
                for field in ALLOWED_FIELDS
                if field in row
                and isinstance(row[field], str)
            }

            orders.append(safe_order)
            counts[status.lower()] += 1

        return {
            "success": True,
            "restaurant_id": "cafe88",
            "total_active": len(orders),
            "counts": counts,
            "orders": orders
        }

    except (OSError, ValueError, http.client.HTTPException):
        raise BackendError("Unable to reach kitchen backend")

    finally:
        conn.close()


import threading

UPDATE_LOCK = threading.Lock()

TRANSITIONS = {
    "New": "Preparing",
    "Preparing": "Ready",
    "Ready": "Served"
}


def update_order(body):

    def reject(code, message):
        return code, {"success": False, "error": message}

    order_id = body.get("order_id")
    table = body.get("table")
    current = body.get("expected_status")
    target = body.get("new_status")

    if (
        not isinstance(order_id, str)
        or not re.fullmatch(r"C88-[A-Za-z0-9_-]{16,100}", order_id)
        or not isinstance(table, str)
        or not re.fullmatch(r"T[0-9]{2}", table)
    ):
        return reject(400, "Invalid order request")

    if (
        not isinstance(current, str)
        or current not in TRANSITIONS
        or TRANSITIONS[current] != target
    ):
        return reject(409, "Invalid status transition")

    if not UPDATE_LOCK.acquire(blocking=False):
        return reject(409, "Another update is in progress")

    conn = None

    try:
        key = KEY_FILE.read_text().strip()

        if not re.fullmatch(r"[a-fA-F0-9]{64}", key):
            return reject(502, "Invalid backend configuration")

        payload = {
            "restaurant_id": "cafe88",
            "order_id": order_id,
            "table": table,
            "expected_status": current,
            "new_status": target
        }

        conn = http.client.HTTPConnection(
            "127.0.0.1", 5678, timeout=45
        )

        conn.request(
            "POST",
            "/webhook/kitchen-update-status",
            body=json.dumps(payload),
            headers={
                "Content-Type": "application/json",
                "X-Kitchen-Key": key
            }
        )

        response = conn.getresponse()
        raw = response.read(65537)

        if len(raw) > 65536 or key.encode() in raw:
            return reject(502, "Invalid backend response")

        data = json.loads(raw)

        if not isinstance(data, dict):
            return reject(502, "Invalid backend response")

        if response.status != 200:

            errors = {
                400: "Invalid update request",
                403: "Order verification failed",
                404: "Order not found",
                409: "Order status changed. Refresh and retry."
            }

            if (
                data.get("success") is False
                and data.get("status_code") == response.status
                and response.status in errors
            ):
                return reject(
                    response.status, errors[response.status]
                )

            return reject(502, "Backend update could not be verified")

        if (
            data.get("success") is not True
            or data.get("order_id") != order_id
            or data.get("table") != table
            or data.get("previous_status") != current
            or data.get("status") != target
            or data.get("restaurant_id") != "cafe88"
            or not isinstance(data.get("updated_at"), str)
        ):
            return reject(502, "Update outcome uncertain. Refresh orders.")

        return 200, {
            "success": True,
            "order_id": order_id,
            "table": table,
            "previous_status": current,
            "status": target,
            "updated_at": data["updated_at"]
        }

    except (OSError, ValueError, http.client.HTTPException):
        return reject(502, "Update outcome uncertain. Refresh orders.")

    finally:
        if conn:
            conn.close()

        UPDATE_LOCK.release()
