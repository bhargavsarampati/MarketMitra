# MarketMitra deployment

The deployment branch is `deploy/render-vercel`. Both deployments are manual. Review changes before deploying from a public repository. Keep credentials, local databases, backups, and generated CLI state out of Git.

## Backend

The [Render health check](https://marketmitra-api-8bxd.onrender.com/healthz) returns `ok`. The API is served under `/api/`. The service root does not serve the frontend.

- Use a Python web service with root directory `backend` and build command `pip install -r requirements.txt`.
- Run `gunicorn --bind 0.0.0.0:$PORT --workers 1 --threads 10 --timeout 120 "hosted:create_app()"` with Python 3.13.11.
- Set `FRONTEND_ORIGIN` to `https://marketmitra-phi.vercel.app` without a trailing slash. Only that origin can submit browser changes. Preview domains are read-only.
- Render supplies `/etc/secrets/marketmitra.json` containing DATABASE_URL, GROQ_API_KEY, GROQ_MODEL and GROQ_VISION_MODEL. The backend also supports these as environment variables. Use the restricted application role on the Supabase session pooler. Never put these secrets in Vercel, a Vite variable, or a repository file.
- Set `METRICS_TOKEN` on Render to the credential created by `npm.cmd run monitoring:setup` in `monitoring/secrets/metrics_token`. It can also be supplied in the existing secret JSON; process environment settings take precedence. `/metrics` stays disabled until a token of at least 32 bytes is configured. Keep Gunicorn at one worker for accurate metrics.
- `/readyz` returns 200 when the Supabase application pool can execute `SELECT 1`, and 503 on failure. Keep Render's liveness check on `/healthz` so a temporary database outage does not cause repeated process restarts.
- On an existing database, preview pending schema changes with `npx.cmd supabase db push --remote --skip-vault --dry-run` and review the project and migration list before applying with `npx.cmd supabase db push --remote --skip-vault`. The catalog uses the private `marketmitra.products` table. No reimport is needed. For a fresh database follow the [Supabase guide](supabase/README.md). Auth uses the app's own users and sessions. Groq is shared by all registered accounts, including new signups. Monitor provider usage and limits.

After pushing a reviewed commit to the deployment branch, run these from an authenticated Render CLI with the correct workspace selected.

```powershell
$serviceId = Read-Host 'Service ID for marketmitra-api from render services'
render deploys create $serviceId --wait --confirm
Invoke-RestMethod https://marketmitra-api-8bxd.onrender.com/healthz
```

## Frontend

Build from the repository root. Deploy only the generated static files plus `frontend/vercel.json`. Run the commands in PowerShell with Vercel CLI signed into the site owner's account. Check that each command succeeds before proceeding.

```powershell
npm.cmd ci
npm.cmd run build
Copy-Item frontend/vercel.json frontend/dist/vercel.json
npx.cmd vercel deploy --cwd frontend/dist --project marketmitra --prod --scope saiteja6 --yes
```

If the backend URL changes, update the API rewrite in `frontend/vercel.json` before building. If the production domain changes, update FRONTEND_ORIGIN on Render. Check sign-up, a quick draft, sign-out and sign-in, and reopening the draft from History at [the public site](https://marketmitra-phi.vercel.app).

## Combined CLI deployment

To prepare the required tools in this workspace, run the [setup script](scripts/setup-deployment.ps1) from a PowerShell session permitted to execute local project scripts and connect to official package sources:

```powershell
.\scripts\setup-deployment.ps1
```

It preserves the original `.venv`, installs Python 3.13 and backend dependencies in `.local/deploy-venv`, runs backend tests, reuses or installs Vercel 69.10.0 and the pinned Supabase CLI, and installs Render CLI from the official GitHub release after checking its published SHA256 checksum. Tool commands are exposed through `.local/deploy-tools/bin` in that PowerShell session. It stops before deployment if any setup or backend check fails. It does not alter system execution policy, network security settings, account permissions, or production data.

After signing into the CLIs and configuring the matching Render metrics credential as described below, the same script can invoke the checked application deployment:

```powershell
.\scripts\setup-deployment.ps1 -Deploy -RenderServiceId '<existing-api-service-id>'
```

During the December 30 setup attempt, Python downloads failed with Windows socket error 10013, npm downloads failed with `EACCES`, and the official Render release API was unreachable. PowerShell also rejected local `.ps1` execution under the machine's current policy. These are host/session restrictions. They were not changed. The setup script was syntax-checked but could not complete installation here. Vercel 69.10.0 and Supabase 3.8.0 were verified locally, and executable command wrappers are available at `.local/deploy-tools/bin/vercel.cmd` and `.local/deploy-tools/bin/supabase.cmd`. Python/backend runtime validation, Render CLI installation, authentication, and deployment remain pending in a suitably permitted environment.

The [deployment script](scripts/deploy.ps1) validates CLI authentication, runs backend/frontend tests and the production build, previews and pushes the linked Supabase schema, publishes application sources to the existing deployment branch, deploys Render, deploys Vercel, and checks the live endpoints. The monitoring integration adds no database migration. Existing accounts, campaigns, catalog records, and Supabase credentials remain in place.

Run from a network-enabled terminal with Python, Git, Node.js, [Render CLI](https://render.com/docs/cli), Vercel CLI, and the pinned Supabase CLI available. Authenticate in your own terminal:

```powershell
render login
& .local/vercel-cli/node_modules/.bin/vercel.cmd login
npx.cmd --no-install supabase login
render services
npm.cmd run monitoring:setup
```

If the local Vercel installation is absent, install it with `npm.cmd install --prefix .local/vercel-cli vercel@69.10.0`. The script also recognizes `vercel.cmd` on PATH. Install backend requirements in a working Python environment. If the existing virtual environment refers to a removed Python installation, create a separate one and pass it explicitly:

```powershell
uv venv --python 3.13 .local/deploy-venv
uv pip install --python .local/deploy-venv/Scripts/python.exe -r backend/requirements.txt
```

Set the matching `METRICS_TOKEN` on the existing Render API before deployment. The default source checkout is `.local/render-source` and must be clean, point to `bhargavsarampati/MarketMitra`, and use `deploy/render-vercel`. It is used because this workspace root has no Git metadata. Sources are copied into that checkout; private local files, databases, build artifacts, and monitoring secrets are excluded. The script makes a commit and pushes that deployment branch. It stops on any failed command.

```powershell
.\scripts\deploy.ps1 -RenderServiceId '<existing-api-service-id>' `
  -Python '.local/deploy-venv/Scripts/python.exe'
```

For monitoring services that have already been provisioned, append `-MonitoringServiceIds @('<blackbox-id>', '<prometheus-id>', '<grafana-id>')`. The script deploys these after the API, in the order supplied. It does not provision paid resources. [The monitoring guide](monitoring/README.md) explains local Docker monitoring and the optional paid Render Blueprint.

Verification can also run separately:

```powershell
node scripts/verify-deployment.mjs
```

It checks Vercel pages and API proxying, Render liveness, Supabase readiness, and protected Prometheus metrics without creating accounts or drafts. The existing production URLs are defaults; set `FRONTEND_URL`, `BACKEND_URL`, and `METRICS_TOKEN` in the process environment to verify other deployments.

## Current integration validation

The Groq fixes also require a backend deployment. They respect token/request reset windows and provider retry durations, return `Retry-After` with HTTP 429, and prevent repeated AI submissions during the Studio countdown. Quick drafts and manual edits remain available. Explicit unsupported-option rejections can adapt once on the same model; all local content checks remain enabled. Incomplete JSON uses the existing bounded correction pass. Rate limits and ambiguous completion connection failures are never automatically replayed. These changes do not increase the provider's account quota.

The production build, all ten frontend unit tests, and the standalone Chrome rate-limit UI regression passed on December 30, 2026. Backend regression tests were added but could not run because the existing Python interpreter was unavailable. Render CLI was missing and Vercel CLI failed its account check with a network error. No cloud deployment was completed in that session. The generic model rejection in the supplied screenshot still needs live backend logs to identify its exact provider error code.

For an application-only release without database changes, use `-SkipDatabase`; this omits Supabase authentication and migration commands while leaving the existing database connection in place. This workspace also contains the earlier monitoring integration, which is included in the source publication. Backend requirements and monitoring must pass the script's checks before publication.

```powershell
.\scripts\deploy.ps1 -RenderServiceId '<existing-api-service-id>' `
  -Python '.local/deploy-venv/Scripts/python.exe' -SkipDatabase
```

The frontend production build and all five frontend unit tests passed in the integration session. Cloud deployment was blocked by this session's network restrictions; Supabase CLI also lacked authentication and Render CLI was unavailable. The existing Python virtual environment referred to an unavailable interpreter, so backend tests and Docker/promtool checks still need to run in a working Python/Docker environment. The new backend and monitoring configuration have not been deployed or checked against the live services from this session.
