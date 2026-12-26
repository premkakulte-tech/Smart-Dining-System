import json
import re
import hmac
import secrets
from http.cookies import SimpleCookie, CookieError
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from auth import StaffAuth
from backend import fetch_orders, BackendError, update_order

HOST = "127.0.0.1"
PORT = 8081
ORIGIN = f"http://{HOST}:{PORT}"
COOKIE = "cafe88_kds_session"

AUTH = StaffAuth()
CSRF_SECRET = secrets.token_bytes(32)


def csrf_token(session):
    return hmac.digest(
        CSRF_SECRET,
        session.encode(),
        "sha256"
    ).hex()


class KitchenHandler(BaseHTTPRequestHandler):

    def setup(self):
        super().setup()
        self.connection.settimeout(10)

    def log_message(self, format, *args):
        pass

    def send_json(self, status, data, cookie=None):
        raw = json.dumps(data).encode("utf-8")

        self.close_connection = True
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")

        if cookie:
            self.send_header("Set-Cookie", cookie)

        self.end_headers()
        self.wfile.write(raw)

    def reject(self, status, message):
        return self.send_json(status, {
            "success": False,
            "error": message
        })

    def valid_host(self):
        return self.headers.get_all("Host") == [
            f"{HOST}:{PORT}"
        ]

    def session_token(self):
        try:
            cookies = SimpleCookie()
            cookies.load(self.headers.get("Cookie", ""))
            entry = cookies.get(COOKIE)

            if entry and re.fullmatch(
                r"[A-Za-z0-9_-]{43}", entry.value
            ):
                return entry.value

        except CookieError:
            pass

        return None

    def read_json(self):
        lengths = self.headers.get_all("Content-Length") or []

        if len(lengths) != 1:
            raise ValueError()

        if self.headers.get("Transfer-Encoding"):
            raise ValueError()

        if not re.fullmatch(r"[0-9]{1,5}", lengths[0]):
            raise ValueError()

        length = int(lengths[0])

        if not 0 < length <= 4096:
            raise ValueError()

        if self.headers.get_content_type() != "application/json":
            raise ValueError()

        raw = self.rfile.read(length)

        if len(raw) != length:
            raise ValueError()

        data = json.loads(raw)

        if not isinstance(data, dict):
            raise ValueError()

        return data

    def do_GET(self):

        if not self.valid_host():
            return self.reject(403, "Invalid host")


        # CAFE88_KDS_STATIC_V1: fixed, public UI shell; all order APIs still require staff auth.
        _assets = {
            "/kitchen/": ("dashboard.html", "text/html; charset=utf-8"),
            "/kitchen/dashboard.css": ("dashboard.css", "text/css; charset=utf-8"),
            "/kitchen/dashboard.js": ("dashboard.js", "text/javascript; charset=utf-8"),
        }
        if self.path in _assets:
            from pathlib import Path
            _filename, _mime = _assets[self.path]
            try:
                _payload = (Path(__file__).resolve().parent / _filename).read_bytes()
            except OSError:
                return self.reject(503, "Kitchen interface unavailable")
            self.close_connection = True
            self.send_response(200)
            self.send_header("Content-Type", _mime)
            self.send_header("Content-Length", str(len(_payload)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("X-Frame-Options", "DENY")
            self.send_header("Referrer-Policy", "no-referrer")
            self.send_header("Cross-Origin-Resource-Policy", "same-origin")
            self.send_header("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'")
            self.end_headers()
            self.wfile.write(_payload)
            return

        if self.path == "/kitchen/api/orders":

            token = self.session_token()

            if not AUTH.verify(token):
                return self.reject(401, "Login required")

            try:
                data = fetch_orders()
                return self.send_json(200, data)

            except (BackendError, OSError):
                return self.reject(
                    502, "Unable to retrieve kitchen orders"
                )

        if self.path == "/kitchen/api/session":

            token = self.session_token()

            if not AUTH.verify(token):
                return self.reject(401, "Login required")

            return self.send_json(200, {
                "success": True,
                "username": "kitchen",
                "csrf_token": csrf_token(token)
            })

        return self.reject(404, "Not found")

    def do_POST(self):

        if not self.valid_host():
            return self.reject(403, "Invalid host")

        if self.headers.get_all("Origin") != [ORIGIN]:
            return self.reject(403, "Invalid origin")

        try:
            body = self.read_json()
        except (ValueError, OSError):
            return self.reject(400, "Invalid request")

        if self.path == "/kitchen/api/login":

            status, token = AUTH.login(
                body.get("username"),
                body.get("password")
            )

            if status == 429:
                return self.reject(429, "Try again later")

            if status != 200:
                return self.reject(401, "Invalid credentials")

            AUTH.logout(self.session_token())

            return self.send_json(200, {
                "success": True,
                "username": "kitchen",
                "csrf_token": csrf_token(token)
            }, cookie=(
                f"{COOKIE}={token}; "
                "Path=/kitchen/; HttpOnly; SameSite=Strict"
            ))

        if self.path == "/kitchen/api/update-status":

            token = self.session_token()

            if not AUTH.verify(token):
                return self.reject(401, "Login required")

            supplied = self.headers.get("X-CSRF-Token", "")

            if not hmac.compare_digest(
                supplied.encode("utf-8"),
                csrf_token(token).encode("ascii")
            ):
                return self.reject(403, "Invalid request token")

            status, data = update_order(body)
            return self.send_json(status, data)

        if self.path == "/kitchen/api/logout":

            token = self.session_token()

            if not AUTH.verify(token):
                return self.reject(401, "Login required")

            supplied = self.headers.get("X-CSRF-Token", "")

            if not hmac.compare_digest(
                supplied.encode("utf-8"),
                csrf_token(token).encode("ascii")
            ):
                return self.reject(403, "Invalid request token")

            AUTH.logout(token)

            return self.send_json(200, {
                "success": True
            }, cookie=(
                f"{COOKIE}=; Path=/kitchen/; "
                "HttpOnly; SameSite=Strict; Max-Age=0"
            ))

        return self.reject(404, "Not found")


if __name__ == "__main__":
    server = ThreadingHTTPServer(
        (HOST, PORT), KitchenHandler
    )

    print("CAFE88 KITCHEN SERVER")
    print("AUTHENTICATION: ENABLED")
    print("ADDRESS:", ORIGIN)
    print("SERVER RUNNING...", flush=True)

    server.serve_forever()
