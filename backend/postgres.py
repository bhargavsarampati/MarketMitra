"""PostgreSQL connections for the threaded MarketMitra API."""
from contextlib import contextmanager

from psycopg import errors
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

from studio import Problem


def configure(conn):
    conn.execute("SET search_path TO marketmitra")


class Database:
    def __init__(self, conn):
        self.conn = conn

    def execute(self, query, args=()):
        # All application SQL is static and uses '?' only for bind parameters.
        return self.conn.execute(query.replace("?", "%s"), args)

    @contextmanager
    def account_transaction(self):
        try:
            with self.conn.transaction():
                yield
        except errors.UniqueViolation as exc:
            raise Problem(409, "This account already exists. Sign in instead.") from exc


def open_pool(url, now):
    pool = ConnectionPool(
        url, min_size=1, max_size=5, timeout=12, open=False,
        kwargs=dict(autocommit=True, row_factory=dict_row, connect_timeout=8),
        configure=configure, check=ConnectionPool.check_connection,
    )
    try:
        pool.open(wait=True, timeout=15)
        with pool.connection() as conn, conn.transaction():
            conn.execute("DELETE FROM sessions WHERE expires <= %s", (now,))
            # Keep guest drafts even when their session has expired.
            conn.execute("""DELETE FROM users WHERE email IS NULL
                AND NOT EXISTS (SELECT FROM sessions WHERE userid=users.id)
                AND NOT EXISTS (SELECT FROM entries WHERE userid=users.id)""")
        return pool
    except Exception:
        pool.close()
        raise
