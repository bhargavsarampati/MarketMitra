# Migrate MarketMitra to Supabase PostgreSQL

Run these commands from the project root in PowerShell. The pinned Supabase CLI v3 pushes the schema. Python copies the records using the same IDs and verifies every field. The app continues to handle sign-in, and photos stay embedded in the product data. The `marketmitra` schema should stay outside the Data API. Keep all database credentials on the backend.

## Prepare a new project

On a fresh checkout install dependencies first. The launcher uses the project's virtual environment automatically.

```powershell
npm.cmd ci
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r backend/requirements.txt
npx.cmd supabase login
npx.cmd supabase orgs list
```

Choose an organization with room for a free project. The example uses Mumbai. Save the database password in a password manager when the CLI prompts for it. If a project already exists, skip creation and use its reference.

```powershell
$org = Read-Host 'Organization ID'
npx.cmd supabase projects create MarketMitra --org-id $org --region ap-south-1
npx.cmd supabase projects list
$ref = Read-Host 'New project reference'
npx.cmd supabase link --project-ref $ref
npx.cmd supabase db push --remote=$ref --skip-vault --dry-run
```

Check that only the expected MarketMitra migrations are pending on the intended project. A fresh project needs the initial schema followed by the product catalog. Wait for provisioning to finish before linking. If a command fails, resolve the error before continuing.

## Import and verify

Sign in locally to save any guest drafts, then stop the app and keep it stopped until the import finishes. The script expects the default SQLite path and no existing DATABASE_URL. The first import uploads the data for verification inside a transaction and rolls back. The second commits and tests a dedicated application login before adding DATABASE_URL to the ignored root .env. Enter the project's database password at the prompt. If the CLI didn't save the pooler URL, append `--pooler-host` and the exact session pooler hostname from [Connect](https://supabase.com/docs/guides/database/connecting-to-postgres) to both Python commands.

```powershell
npx.cmd supabase db push --remote=$ref --skip-vault
.\.venv\Scripts\python.exe backend/migrate.py --project-ref $ref
.\.venv\Scripts\python.exe backend/migrate.py --project-ref $ref --apply
npm.cmd start
```

Check that startup reports PostgreSQL. Sign in with the existing account, open History, check old drafts and photos, and test saving a new draft. Existing session cookies expire on the new database. Empty guest accounts are omitted. The importer stops if any draft has no registered owner or destination rows differ.

## Recovery

Each run makes a private, integrity-checked SQLite backup under `.local/before-supabase-*.sqlite`. A failed verification leaves the original configuration in place. If the import committed but the new login failed, retry the same import before using the app. A matching target allows the script to reset the application password. To revert, stop the app, remove DATABASE_URL from the environment and .env, and restart. The original SQLite file remains intact. Any new cloud changes must be reconciled separately.
