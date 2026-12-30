"""One-time SQLite import after applying the Supabase CLI migration."""
import argparse
import getpass
import json
import os
from pathlib import Path
import re
import secrets
import sqlite3
from contextlib import closing
from datetime import datetime, timezone
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]
USER_FIELDS = "id,email,password,brand"
ENTRY_FIELDS = "id,userid,created,product,content,mode,favorite,studio,revision"


def snapshot(source):
    # SQLite backup includes committed WAL pages, even when the main file is tiny.
    name = datetime.now(timezone.utc).strftime("before-supabase-%Y%m%dT%H%M%S%f.sqlite")
    dest = source.with_name(name)
    with closing(sqlite3.connect(source.resolve().as_uri() + "?mode=ro", uri=True)) as db:
        with closing(sqlite3.connect(dest)) as copy:
            db.backup(copy)
            if copy.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
                raise ValueError("SQLite integrity check failed")
    print("Verified SQLite backup:", dest)
    return dest


def read_records(path):
    with closing(sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True)) as db:
        users = db.execute(f"SELECT {USER_FIELDS} FROM users WHERE email IS NOT NULL ORDER BY id").fetchall()
        entries = db.execute(f"SELECT {ENTRY_FIELDS} FROM entries ORDER BY id").fetchall()
    owners = {row[0] for row in users}
    if any(row[1] not in owners for row in entries):
        raise ValueError("Sign in locally to claim guest drafts or resolve missing owners before migrating.")
    for row in users:
        json.loads(row[3])
    drafts = []
    for row in entries:
        for value in (row[3], row[4], row[7]):
            if value is not None:
                json.loads(value)
        if row[6] not in (0, 1):
            raise ValueError("Invalid favorite flag")
        drafts.append((*row[:6], bool(row[6]), *row[7:]))
    return users, drafts


def verify(conn, users, drafts):
    for table, fields, expected in (("users", USER_FIELDS, users), ("entries", ENTRY_FIELDS, drafts)):
        rows = conn.execute(f"SELECT {fields} FROM marketmitra.{table} ORDER BY id").fetchall()
        if sorted(rows) != expected:
            raise ValueError(f"Data mismatch in {table}. Refusing to switch databases.")
    if conn.execute("SELECT count(*) FROM marketmitra.sessions").fetchone()[0]:
        raise ValueError("Destination already has active sessions")


def transfer(conn, users, drafts, password, dry_run=False):
    from psycopg import sql
    with conn.transaction(force_rollback=dry_run):
        conn.execute("LOCK TABLE marketmitra.users, marketmitra.entries, marketmitra.sessions IN EXCLUSIVE MODE")
        # A retry after a connection failure is safe only when every field still matches.
        occupied = conn.execute("""SELECT EXISTS (SELECT FROM marketmitra.users)
            OR EXISTS (SELECT FROM marketmitra.entries)""").fetchone()[0]
        if not occupied:
            with conn.cursor() as cur:
                cur.executemany(f"INSERT INTO marketmitra.users ({USER_FIELDS}) VALUES (%s,%s,%s,%s)", users)
                cur.executemany(f"""INSERT INTO marketmitra.entries ({ENTRY_FIELDS})
                    VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)""", drafts)
        verify(conn, users, drafts)
        verifier = conn.pgconn.encrypt_password(password.encode(), b"marketmitra_app", b"scram-sha-256")
        conn.execute(sql.SQL("ALTER ROLE marketmitra_app LOGIN PASSWORD {}").format(sql.Literal(verifier.decode())))


def connection_host(ref, host):
    state = ROOT / "supabase" / ".temp"
    linked = state / "project-ref"
    if linked.exists() and linked.read_text().strip() != ref:
        raise ValueError("The linked Supabase project does not match --project-ref")
    if not host and (state / "pooler-url").exists():
        address = urlsplit((state / "pooler-url").read_text().strip())
        if address.username != f"postgres.{ref}":
            raise ValueError("Pooler URL belongs to a different project")
        host = address.hostname
    if not host or not re.fullmatch(r"[a-z0-9-]+\.pooler\.supabase\.com", host):
        raise ValueError("Supply --pooler-host with the session pooler hostname from Supabase Connect")
    return host


def main():
    import psycopg

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project-ref", required=True)
    parser.add_argument("--pooler-host")
    parser.add_argument("--apply", action="store_true", help="Commit and switch .env after verification")
    args = parser.parse_args()
    ref = args.project_ref
    if not re.fullmatch("[a-z]{20}", ref):
        parser.error("Expected a Supabase project reference")
    host = connection_host(ref, args.pooler_host)
    env = ROOT / ".env"
    original = env.read_text("utf-8-sig") if env.exists() else ""
    if os.getenv("DATABASE_URL") or re.search(r"(?m)^\s*DATABASE_URL\s*=[ \t]*\S", original):
        parser.error("DATABASE_URL already configured. Refusing to overwrite it.")
    if os.getenv("DB_PATH") or re.search(r"(?m)^\s*DB_PATH\s*=", original):
        parser.error("Expected the default .local/marketmitra.sqlite database")
    users, drafts = read_records(snapshot(ROOT / ".local" / "marketmitra.sqlite"))
    print(f"Project {ref}: {len(users)} accounts, {len(drafts)} drafts, no sessions")
    admin = os.getenv("SUPABASE_DB_PASSWORD") or getpass.getpass("Supabase database password: ")
    password = secrets.token_urlsafe(36)
    with psycopg.connect(host=host, port=5432, user=f"postgres.{ref}", password=admin,
                         dbname="postgres", sslmode="require", autocommit=True, connect_timeout=12) as conn:
        transfer(conn, users, drafts, password, dry_run=not args.apply)
    if not args.apply:
        print("Verified trial import and rolled back. Re-run with --apply to commit.")
        return
    url = f"postgresql://marketmitra_app.{ref}:{password}@{host}:5432/postgres?sslmode=require"
    with psycopg.connect(url, connect_timeout=12) as app:
        verify(app, users, drafts)
    if (env.read_text("utf-8-sig") if env.exists() else "") != original:
        raise ValueError(".env changed during migration. Configuration left untouched.")
    updated = re.sub(r"(?m)^[ \t]*DATABASE_URL[ \t]*=[ \t]*$", "", original)
    tmp = ROOT / ".local" / "supabase.env.tmp"
    tmp.write_text(updated.rstrip("\n") + "\nDATABASE_URL=" + url + "\n", encoding="utf-8")
    tmp.replace(env)
    print("Verified all fields with the application role. Restart MarketMitra and sign in again.")


if __name__ == "__main__":
    import psycopg
    try:
        main()
    except psycopg.Error as exc:
        # Database errors can include private row contents.
        raise SystemExit(f"PostgreSQL failed ({type(exc).__name__}, SQLSTATE {exc.sqlstate}). Check project, schema and credentials.") from None
