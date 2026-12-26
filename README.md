# Café88 Smart Dining

Café88 is a local-development QR ordering system. Diners scan a table QR code, browse the menu, and track their order. Staff use a separate dashboard to view active orders and update their status. Python serves the customer and kitchen interfaces, n8n runs the workflows, and Google Sheets holds the operational data.

## Repository contents

| Path | Contents |
| --- | --- |
| `frontend/` | Customer interface, theme integration and diagnostics |
| `core/` | Browser modules for API access, the menu, cart, table validation and order recovery |
| `gateway/server.py` | Customer gateway and n8n webhook proxy |
| `kitchen/` | Staff dashboard, local login and kitchen webhook integration |
| `themes/` | Café88 theme reference |
| `docker-compose.yml` | Local n8n container and persistent Docker volume |
| `data/` | Synthetic restaurant configuration, menu, table and kitchen response examples |
| [docs/PROJECT.md](docs/PROJECT.md) | Architecture, missing dependencies and end-to-end checklist |

## Run locally

Use Python 3 and Docker with Compose. If you already have an n8n instance for Café88, start that instance so it retains the workflows and credentials saved in its existing Docker volume. For a fresh setup, run:

```sh
docker compose up -d
```

Open n8n at <http://127.0.0.1:5678>. Import the current workflow exports, reconnect Google Sheets credentials, point the workflows at a test spreadsheet and publish the webhooks listed in the project notes. The example data documents API response shapes and provides sample records for development.

From the repository root, start the customer server and open <http://127.0.0.1:8080/index-v8.html?table=01>.

```sh
python3 gateway/server.py
```

Provision the local kitchen credential files described in the project notes. In a second terminal, start the kitchen server and open <http://127.0.0.1:8081/kitchen/>.

```sh
python3 kitchen/server.py
```

Both servers bind to loopback for local development. A QR scanned on another device needs a URL that device can reach. Keep generated table links, staff credentials, live order records, spreadsheet identifiers and n8n credentials outside version control.
