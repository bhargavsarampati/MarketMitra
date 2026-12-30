import sqlite3
import sys
import tempfile
import unittest
from contextlib import closing
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import app
import migrate


class SQLiteExport(unittest.TestCase):
    def test_wal_snapshot_keeps_account_and_all_draft_fields(self):
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "test.sqlite"
            with closing(app.open_db(source)) as db:
                db.execute("INSERT INTO users VALUES('guest', NULL, NULL, '{}')")
                account = ("owner", "test@example.test", b"\x00\xff", '{"name":"Soléa"}')
                db.execute("INSERT INTO users VALUES(?,?,?,?)", account)
                db.execute("INSERT INTO sessions VALUES('private', 'owner', 9999999999999)")
                draft = ("id", "owner", 1798023169613, '{"photo":"data:image/jpeg;base64,/9j/"}',
                         '{"text":"తెలుగు"}', "template", 1, None, 12)
                db.execute("INSERT INTO entries VALUES(?,?,?,?,?,?,?,?,?)", draft)
                backup = migrate.snapshot(source)
                db.execute("UPDATE entries SET userid='guest'")
                with self.assertRaisesRegex(ValueError, "guest drafts"):
                    migrate.read_records(source)
                users, entries = migrate.read_records(backup)
                self.assertEqual(users, [account])
                self.assertEqual(entries, [draft])
                self.assertIs(entries[0][6], True)

    def test_missing_source_does_not_create_an_empty_database(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "missing.sqlite"
            with self.assertRaises(sqlite3.OperationalError):
                migrate.snapshot(path)
            self.assertFalse(path.exists())
