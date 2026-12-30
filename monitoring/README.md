# MarketMitra monitoring

Prometheus scrapes the Render API every 30 seconds. Grafana provisions the `MarketMitra · Production` dashboard with 14 panels. A private Blackbox exporter checks the Vercel home page and the API's Supabase readiness every minute. These checks use the existing production URLs in `prometheus/prometheus.yml`.

## Backend endpoints

| Endpoint | Purpose | Authentication |
| --- | --- | --- |
| `/healthz` | Process liveness; no database query | Public |
| `/readyz` | Runs `SELECT 1` through the Supabase application pool; returns 503 on failure | Public |
| `/metrics` | Prometheus text format, process and application metrics | `Authorization: Bearer <METRICS_TOKEN>` |

The hosted API returns 404 for `/metrics` until `METRICS_TOKEN` is configured. A configured endpoint returns 401 without the correct credential. Credentials need at least 32 bytes. GET and HEAD are supported. Scraping does not create sessions, and responses disable caching. The endpoint is on Render directly; Vercel continues to proxy only `/api/`.

Metrics include completed requests by method, normalized route and status, server processing duration, requests in progress, Python process statistics, and database pool size, capacity, available connections and waiting requests. Dynamic product and draft IDs are reduced to `:id`. Unknown routes and methods use fixed labels. No account, product, prompt, cookie, database URL, query string or credential labels are collected. The token is checked in constant time.

Keep Gunicorn at **one worker with ten threads**, as configured in `render.yaml`. Each process has an independent in-memory registry. Increasing worker count requires Prometheus multiprocess collection first. Counters reset when Render restarts; dashboard queries use rates. Readiness checks verify the connection, not every application table or external AI provider.

## Start monitoring on a Docker host

These commands monitor the hosted app, including when Docker runs on your laptop. Monitoring stops when that Docker host stops.

```powershell
npm.cmd run monitoring:setup
```

This creates two random credentials under the ignored `monitoring/secrets` directory. It preserves existing files and does not print their values. Read `monitoring/secrets/metrics_token` privately and set **METRICS_TOKEN** to that value on the existing Render API. Deploy the backend using the [CLI deployment guide](../DEPLOYMENT.md). Keep these files private; file modes on Windows do not replace Windows account permissions.

With Docker running:

```powershell
npm.cmd run monitoring:check
npm.cmd run monitoring:start
docker compose -f monitoring/compose.yaml ps
```

Open [Grafana](http://localhost:3000), sign in as `admin` using the password in `monitoring/secrets/grafana_admin_password`, then open **MarketMitra → MarketMitra · Production**. [Prometheus targets](http://localhost:9090/targets) should show the API, Prometheus and both website probes as UP. A successful scrape needs the new backend code and matching credential on Render.

Ports 3000 and 9090 bind to loopback. Blackbox has no published port. Named volumes retain Grafana settings and Prometheus history. Prometheus retains at most 15 days or 1 GB, whichever comes first. `npm.cmd run monitoring:stop` retains those volumes. The Grafana admin credential initializes a new data volume; changing the file alone does not reset an existing admin password.

## Run monitoring continuously on Render

The root [render.yaml](../render.yaml) is an optional provisioning template for the backend and three monitoring services. Applying it provisions **three paid Starter services and two persistent disks**. Local Docker monitoring does not require those Render resources. No new cloud resources are created by the setup script or the CLI deployment script.

Review the Blueprint resource plan against the existing API service before applying it. Keep its existing restricted Supabase application connection and Groq key. A Blueprint is not an automatic import of the current service. If provisioning creates a different API URL, update `frontend/vercel.json`, `prometheus/prometheus.yml`, the dashboard links, and the verification script defaults before deployment. `FRONTEND_ORIGIN` must remain the exact production Vercel origin.

The Blueprint passes the backend's generated `METRICS_TOKEN` to Prometheus through a service environment reference. Blackbox and Prometheus remain private. Grafana connects to Prometheus through Render's private network, uses a generated admin password and sets its public root URL from `RENDER_EXTERNAL_URL`. Dashboards live outside the persistent Grafana data mount so updated images refresh them. Use the generated credential from Render when verifying a Blueprint deployment; it can differ from a locally generated credential.

Once resources exist, deploy changes through Render CLI in backend, Blackbox, Prometheus, Grafana order:

```powershell
render services
render deploys create <api-service-id> --wait --confirm
render deploys create <blackbox-service-id> --wait --confirm
render deploys create <prometheus-service-id> --wait --confirm
render deploys create <grafana-service-id> --wait --confirm
```

Use the public Grafana URL from Render and the generated `GF_SECURITY_ADMIN_PASSWORD`. Retention and configuration match the Docker setup. Paid plans and disks are needed for continuous monitoring and persistent history. The probes send regular traffic to the free API, which can keep it awake and consume service hours.

## Alerts

Prometheus evaluates five rules: API scrape failure, website/readiness or probe exporter failure, API 5xx error rate, slow interactive requests, and sustained database pool waiting. Availability alerts wait five minutes. Error rate requires at least 20 requests over five minutes. Latency alerts exclude AI routes and require the same traffic floor. Quick drafts and AI generation share `/api/generate`, so the AI panel includes both. Histograms include database/provider waits, but exclude response transfer time.

Rules appear in Prometheus and the dashboard's active alert count. Notification delivery needs an Alertmanager and your chosen receiver; this project does not configure a recipient. Prometheus alerts are not Grafana-managed alert rules. No messages are sent by the supplied configuration.

## Verify and maintain

```powershell
node scripts/verify-deployment.mjs
docker compose -f monitoring/compose.yaml logs --tail 100 prometheus grafana blackbox
```

Verification checks the live frontend routes, Vercel API proxy, database readiness, and authenticated/unauthenticated metrics responses without creating user records. Set `METRICS_TOKEN` in the process environment if the backend uses a different credential from the local file. `BACKEND_URL` and `FRONTEND_URL` override the existing production URLs.

Edit `scripts/build-monitoring-dashboard.mjs` to change dashboard panels, then run it with Node and redeploy Grafana (or restart the local container). To rotate the scrape credential, update both the backend and scraper and redeploy/restart them. Provisioned dashboards and data sources are kept in the repository.
