# Project notes

## Architecture

1. The table QR opens the customer website with a table number and its private verification token. The customer gateway proxies verification, menu and restaurant configuration requests to n8n.
2. The customer builds a cart and submits it through the gateway. The n8n workflow is responsible for checking prices and availability, handling duplicate submissions and recording orders in Google Sheets.
3. Staff sign in to the kitchen dashboard. The kitchen server uses a separate API key to retrieve and update orders in n8n. The customer site retrieves order status and estimated ready time through the gateway.

## State of the build

The planning chat recorded a live kitchen dashboard displaying three existing orders and a successful Table 01 verification earlier in testing. Its last customer-side report showed the page loading with an unavailable live menu and an unverified Table 01 link. A fresh order through the complete customer-to-kitchen flow is still unverified.

The source currently dispatches `POST /api/qr-order` to `forward_order()`, which calls the n8n webhook. The startup banner still prints “Order forwarding: Disabled.” Use the route and the upstream response to diagnose checkout. Start by verifying the live menu:

```sh
curl -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:5678/webhook/menu-data
curl -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8080/api/menu-data
```

A direct webhook failure points to the n8n listener, webhook publication or workflow execution. If the direct call succeeds and the gateway call fails, check the gateway's backend base URL. `SMART_DINING_BACKEND` defaults to `http://127.0.0.1:5678/webhook`.

## n8n exports to add

The local `workflows/` directory was empty. Export the current versions from the running n8n instance. Review them for credentials, authorization headers, live spreadsheet IDs, pinned data and private URLs before adding them. Local order-processing backup exports predate some of the integration work.

| Method | Production webhook path | Role |
| --- | --- | --- |
| GET | `/webhook/restaurant-config` | Customer configuration |
| GET | `/webhook/menu-data` | Live menu and availability |
| POST | `/webhook/verify-table` | Verify the table QR |
| POST | `/webhook/qr-order` | Submit an order |
| POST | `/webhook/order-status` | Retrieve customer order status |
| GET | `/webhook/kitchen-orders` | List active kitchen orders |
| POST | `/webhook/kitchen-update-status` | Update kitchen order status |

The kitchen server reads the matching n8n key from `~/.config/cafe88/kitchen-api-key`. It expects 64 hexadecimal characters. Staff login reads `~/.config/cafe88/kitchen-staff-login.json` with the fields `username`, `algorithm` (`pbkdf2-sha256`), `salt` (hex), `iterations` and `password_hash` (hex). Keep these files local. For a test spreadsheet, create sheets and headers using the active workflow mappings. The synthetic data files are API examples and table reference data, so check those mappings before importing records into Sheets.

## End-to-end checklist

- [ ] Confirm n8n serves valid restaurant configuration and live menu data, and the customer gateway returns both.
- [ ] Verify Table 01 using a privately generated test QR link.
- [ ] Place a fresh order in the test spreadsheet and confirm that a retry creates only one order.
- [ ] Confirm that the order appears as New in the signed-in kitchen dashboard.
- [ ] Advance the order through Preparing, Ready and Served. Verify the customer status and estimated wait display.
- [ ] Verify dashboard refresh and logout, then confirm that the served order leaves the active queue.
