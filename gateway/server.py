"""
Universal Smart Dining System
Local Web Gateway v1.0
Python standard library only.
"""

import json
import os

from pathlib import Path
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.request import Request, urlopen
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit


ROOT = Path(__file__).resolve().parent.parent

HOST = "127.0.0.1"
PORT = 8080

BACKEND = os.environ.get(
    "SMART_DINING_BACKEND",
    "http://127.0.0.1:5678/webhook"
).rstrip("/")

API_ROUTES = {
    "/api/restaurant-config": "/restaurant-config",
    "/api/menu-data": "/menu-data"
}

STATIC_FILES = {
    "/core/table.js": "core/table.js",
    "/core/cart-storage.js": "core/cart-storage.js",
    "/frontend/theme.js": "frontend/theme.js",
    "/index-v8.html": "frontend/index-v8.html",
    "/frontend/adapter.js": "frontend/adapter.js",
    "/diagnostics.html": "frontend/diagnostics.html",
    "/": "frontend/index.html",
    "/index.html": "frontend/index.html",
    "/core/api.js": "core/api.js",
    "/core/config.js": "core/config.js",
    "/core/menu.js": "core/menu.js",
    "/core/cart.js": "core/cart.js",
    "/core/recovery.js": "core/recovery.js",
    "/core/checkout.js": "core/checkout.js"
}


class Gateway(BaseHTTPRequestHandler):

    def send_content(self, status, content, content_type):

        self.send_response(status)

        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(content)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("X-Frame-Options", "DENY")

        self.end_headers()
        self.wfile.write(content)

    def send_json(self, status, data):

        content = json.dumps(data).encode("utf-8")

        self.send_content(
            status,
            content,
            "application/json; charset=utf-8"
        )

    def serve_static(self, path):

        relative = STATIC_FILES.get(path)

        if relative is None:
            self.send_json(404, {
                "success": False,
                "error": "Route not found"
            })
            return

        file_path = ROOT / relative

        if not file_path.is_file():
            self.send_json(404, {
                "success": False,
                "error": "File not found"
            })
            return

        content_type = (
            "text/javascript; charset=utf-8"
            if file_path.suffix == ".js"
            else "text/html; charset=utf-8"
        )

        self.send_content(
            200,
            file_path.read_bytes(),
            content_type
        )

    def proxy_api(self, path):

        route = API_ROUTES[path]

        request = Request(
            BACKEND + route,
            headers={
                "Accept": "application/json"
            },
            method="GET"
        )

        try:

            with urlopen(request, timeout=60) as response:

                data = json.loads(
                    response.read().decode("utf-8")
                )

                self.send_json(response.status, data)

        except HTTPError as error:

            self.send_json(error.code, {
                "success": False,
                "error": "Backend request rejected"
            })

        except (URLError, TimeoutError, ValueError, OSError):

            self.send_json(502, {
                "success": False,
                "error": "Backend unavailable"
            })

    def do_GET(self):

        path = urlsplit(self.path).path

        if path == "/health":

            self.send_json(200, {
                "success": True,
                "service": "Universal Smart Dining Gateway",
                "version": "1.0",
                "mode": "local-development",
                "ordering_proxy_enabled": True
            })

        elif path in API_ROUTES:

            self.proxy_api(path)

        else:

            self.serve_static(path)

    def forward_order(self):
        import re
        import math
        from urllib.request import build_opener, HTTPRedirectHandler

        def reject(status, message):
            self.close_connection = True
            return self.send_json(status, {
                "success": False,
                "error": message
            })

        if self.headers.get_content_type() != "application/json":
            return reject(415, "JSON required")

        try:
            lengths = self.headers.get_all("Content-Length") or []

            if len(lengths) != 1 or self.headers.get("Transfer-Encoding"):
                return reject(400, "Invalid request")

            if not re.fullmatch(r"[0-9]{1,5}", lengths[0]):
                return reject(400, "Invalid request")

            length = int(lengths[0])

            if not 0 < length <= 16384:
                return reject(400, "Invalid request size")

            self.connection.settimeout(10)
            raw = self.rfile.read(length)

            if len(raw) != length:
                return reject(400, "Incomplete request")

            body = json.loads(raw)

            if not isinstance(body, dict):
                return reject(400, "Invalid request body")

        except (ValueError, OSError):
            return reject(400, "Invalid request")

        patterns = {
            "restaurant_id": r"[a-z0-9][a-z0-9-]{0,63}",
            "table": r"T[0-9]{2}",
            "qr_token": r"[A-Za-z0-9_-]{43}",
            "request_id": r"[A-Za-z0-9_-]{16,100}",
            "recovery_key": r"[A-Fa-f0-9]{64}"
        }

        payload = {}

        for field, pattern in patterns.items():
            value = body.get(field)

            if not isinstance(value, str) or not re.fullmatch(pattern, value):
                return reject(400, "Invalid " + field)

            payload[field] = value

        note = body.get("note", "")
        items = body.get("items")

        if not isinstance(note, str) or len(note) > 250:
            return reject(400, "Invalid order note")

        if not isinstance(items, list) or not 1 <= len(items) <= 48:
            return reject(400, "Invalid or empty cart")

        quantities = {}

        for item in items:
            if not isinstance(item, dict):
                return reject(400, "Invalid item")

            item_id = item.get("item_id")
            qty = item.get("quantity")

            if (
                not isinstance(item_id, str)
                or not re.fullmatch(r"C88[0-9]{3}", item_id)
                or type(qty) is not int
                or not 1 <= qty <= 20
            ):
                return reject(400, "Invalid item")

            quantities[item_id] = quantities.get(item_id, 0) + qty

            if quantities[item_id] > 20:
                return reject(400, "Quantity limit exceeded")

        if sum(quantities.values()) > 100:
            return reject(400, "Order quantity limit exceeded")

        payload["items"] = [
            {"item_id": item_id, "quantity": qty}
            for item_id, qty in quantities.items()
        ]

        payload["note"] = note.strip()

        class NoRedirect(HTTPRedirectHandler):
            def redirect_request(self, *args, **kwargs):
                return None

        request = Request(
            BACKEND + "/qr-order",
            data=json.dumps(payload).encode("utf-8"),
            headers={
                "Content-Type": "application/json",
                "Accept": "application/json"
            },
            method="POST"
        )

        def valid_amount(value):
            return (
                type(value) in (int, float)
                and 0 <= value <= 10**12
                and math.isfinite(value)
            )

        try:
            with build_opener(NoRedirect).open(request, timeout=45) as response:
                raw = response.read(65537)

                if len(raw) > 65536:
                    return reject(502, "Invalid order response")

                data = json.loads(raw)

                if (
                    response.status != 200
                    or not isinstance(data, dict)
                    or data.get("success") is not True
                    or data.get("table") != payload["table"]
                    or not isinstance(data.get("order_id"), str)
                    or data["order_id"].lower() != ("C88-" + payload["request_id"]).lower()
                    or not isinstance(data.get("order_token"), str)
                    or not re.fullmatch(r"[a-fA-F0-9]{64}", data["order_token"])
                    or data.get("currency") != "INR"
                    or not isinstance(data.get("items"), list)
                ):
                    return reject(502, "Invalid order confirmation")

                if not all(
                    valid_amount(data.get(key))
                    for key in ("subtotal", "tax", "total")
                ):
                    return reject(502, "Invalid order amounts")

                expected = dict(quantities)
                safe_items = []

                for item in data["items"]:
                    if not isinstance(item, dict):
                        return reject(502, "Invalid order confirmation")

                    item_id = item.get("item_id")
                    qty = item.get("quantity")

                    if (
                        not isinstance(item_id, str)
                        or item_id not in expected
                        or type(qty) is not int
                        or qty != expected[item_id]
                        or not isinstance(item.get("item"), str)
                        or not valid_amount(item.get("price"))
                        or not valid_amount(item.get("total"))
                    ):
                        return reject(502, "Order confirmation mismatch")

                    del expected[item_id]

                    safe_items.append({
                        key: item[key]
                        for key in (
                            "item_id", "item", "price",
                            "quantity", "total"
                        )
                    })

                if expected:
                    return reject(502, "Incomplete order confirmation")

                result = {
                    "success": True,
                    "recovered": data.get("recovered") is True,
                    "items": safe_items
                }

                for key in (
                    "order_id", "order_token", "table",
                    "restaurant", "session_id", "status",
                    "currency", "subtotal", "tax", "total",
                    "eta_minutes", "estimated_ready_at", "created_at"
                ):
                    value = data.get(key)

                    if type(value) in (str, int, float):
                        result[key] = value

                return self.send_json(200, result)

        except HTTPError as error:
            code = error.code
            error.close()

            messages = {
                400: "Order request rejected",
                403: "Table verification failed",
                409: "Order conflict or unavailable items"
            }

            if code in messages:
                return reject(code, messages[code])

            return reject(502, "Order outcome uncertain")

        except (URLError, TimeoutError, ValueError, OSError):
            return reject(502, "Order outcome uncertain")



    def forward_order_status(self):
        import re
        from datetime import datetime
        from urllib.request import build_opener, HTTPRedirectHandler

        def reject(status, message):
            self.close_connection = True
            return self.send_json(status, {
                "success": False,
                "error": message
            })

        if self.headers.get_content_type() != "application/json":
            return reject(415, "JSON required")

        try:
            lengths = self.headers.get_all("Content-Length") or []

            if len(lengths) != 1 or self.headers.get("Transfer-Encoding"):
                return reject(400, "Invalid request")

            if not re.fullmatch(r"[0-9]{1,5}", lengths[0]):
                return reject(400, "Invalid request")

            length = int(lengths[0])

            if not 0 < length <= 4096:
                return reject(400, "Invalid request size")

            self.connection.settimeout(10)
            raw = self.rfile.read(length)

            if len(raw) != length:
                return reject(400, "Incomplete request")

            body = json.loads(raw)

            if not isinstance(body, dict):
                return reject(400, "Invalid request body")

        except (ValueError, OSError):
            return reject(400, "Invalid request")

        patterns = {
            "restaurant_id": r"[a-z0-9][a-z0-9-]{0,63}",
            "order_id": r"C88-[A-Za-z0-9_-]{16,100}",
            "table": r"T[0-9]{2}",
            "order_token": r"[a-fA-F0-9]{64}"
        }

        payload = {}

        for field, pattern in patterns.items():
            value = body.get(field)

            if (
                not isinstance(value, str)
                or not re.fullmatch(pattern, value)
            ):
                return reject(400, "Invalid " + field)

            payload[field] = value

        payload["order_token"] = payload["order_token"].lower()

        class NoRedirect(HTTPRedirectHandler):
            def redirect_request(self, *args, **kwargs):
                return None

        request = Request(
            BACKEND + "/order-status",
            data=json.dumps(payload).encode("utf-8"),
            headers={
                "Content-Type": "application/json",
                "Accept": "application/json"
            },
            method="POST"
        )

        allowed_statuses = {
            "New",
            "Preparing",
            "Ready",
            "Served",
            "Cancelled"
        }

        try:
            with build_opener(NoRedirect).open(
                request, timeout=15
            ) as response:

                raw = response.read(8193)

                if len(raw) > 8192:
                    return reject(502, "Invalid status response")

                data = json.loads(raw)

                if (
                    response.status != 200
                    or not isinstance(data, dict)
                    or data.get("success") is not True
                    or data.get("restaurant_id") != payload["restaurant_id"]
                    or data.get("order_id") != payload["order_id"]
                    or data.get("table") != payload["table"]
                    or not isinstance(data.get("status"), str)
                    or data["status"] not in allowed_statuses
                ):
                    return reject(502, "Invalid status response")

                result = {
                    "success": True,
                    "restaurant_id": payload["restaurant_id"],
                    "order_id": payload["order_id"],
                    "table": payload["table"],
                    "status": data["status"]
                }

                for key in (
                    "created_at",
                    "updated_at",
                    "estimated_ready_at"
                ):
                    value = data.get(key)

                    if value is None:
                        result[key] = None
                        continue

                    if (
                        not isinstance(value, str)
                        or not value.endswith("Z")
                        or len(value) > 30
                    ):
                        return reject(502, "Invalid status timestamps")

                    datetime.fromisoformat(value[:-1] + "+00:00")
                    result[key] = value

                return self.send_json(200, result)

        except HTTPError as error:
            code = error.code
            error.close()

            if code in (400, 403):
                return reject(code, "Order verification failed")

            return reject(502, "Order status unavailable")

        except (URLError, TimeoutError, ValueError, OSError):
            return reject(502, "Order status unavailable")

    def do_POST(self):
        if self.path == "/api/order-status":
            return self.forward_order_status()

        if self.path == "/api/qr-order":
            return self.forward_order()

        import re

        def reject(status, message):
            self.close_connection = True
            self.send_json(status, {
                "success": False,
                "verified": False,
                "error": message
            })

        if self.path != "/api/verify-table":
            return reject(405, "Order forwarding not enabled yet")

        if self.headers.get_content_type() != "application/json":
            return reject(415, "JSON required")

        try:
            lengths = self.headers.get_all("Content-Length") or []

            if len(lengths) != 1 or self.headers.get("Transfer-Encoding"):
                return reject(400, "Invalid request")

            length = int(lengths[0])

            if not 0 < length <= 4096:
                return reject(400, "Invalid request")

            self.connection.settimeout(10)
            payload = json.loads(self.rfile.read(length))

            if not isinstance(payload, dict):
                return reject(400, "Invalid request")

            rest = payload.get("restaurant_id")
            table = payload.get("table_id")
            token = payload.get("token")

            if not (
                isinstance(rest, str)
                and re.fullmatch(r"[a-z0-9][a-z0-9-]{0,63}", rest)
                and isinstance(table, str)
                and re.fullmatch(r"[0-9]{1,3}", table)
                and 1 <= int(table) <= 999
                and isinstance(token, str)
                and re.fullmatch(r"[A-Za-z0-9_-]{43}", token)
            ):
                return reject(400, "Invalid table verification request")

        except (ValueError, OSError):
            return reject(400, "Invalid request")

        prefix, separator, _ = API_ROUTES["/api/menu-data"].rpartition("/")
        endpoint = BACKEND + prefix + separator + "verify-table"

        request = Request(
            endpoint,
            data=json.dumps({
                "restaurant_id": rest,
                "table_id": table,
                "token": token
            }).encode("utf-8"),
            headers={
                "Content-Type": "application/json",
                "Accept": "application/json"
            },
            method="POST"
        )

        try:
            with urlopen(request, timeout=30) as response:
                result = json.loads(response.read(8192))
                expected = "T" + str(int(table)).zfill(2)

                if (
                    response.status == 200
                    and isinstance(result, dict)
                    and result.get("success") is True
                    and result.get("verified") is True
                    and result.get("restaurant_id") == rest
                    and result.get("table_id") == expected
                ):
                    return self.send_json(200, {
                        "success": True,
                        "verified": True,
                        "restaurant_id": rest,
                        "table_id": expected,
                        "table_number": str(int(table)).zfill(2)
                    })

                return reject(502, "Invalid verification response")

        except HTTPError as error:
            if error.code in (400, 403):
                return reject(error.code, "Table verification failed")
            return reject(502, "Verification backend unavailable")

        except (URLError, TimeoutError, ValueError, OSError):
            return reject(502, "Verification backend unavailable")

    def log_message(self, format, *args):

        print("[Gateway]", format % args)


if __name__ == "__main__":

    server = ThreadingHTTPServer(
        (HOST, PORT),
        Gateway
    )

    print("")
    print("Universal Smart Dining Gateway v1.0")
    print("-----------------------------------")
    print(f"Website: http://localhost:{PORT}")
    print(f"Backend: {BACKEND}")
    print("Mode: Local development")
    print("Order forwarding: Disabled")
    print("Press Ctrl+C to stop.")
    print("")

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nGateway stopped.")
    finally:
        server.server_close()
