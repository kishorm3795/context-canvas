import asyncio
import sqlite3
import threading
from concurrent.futures import ThreadPoolExecutor

import pytest

from app.ledger import SQLiteLedger


def track_connections(monkeypatch, *, fail_setup=False, synchronize_wal=False):
    original_connect = sqlite3.connect
    connections = []
    wal_calls = []
    first_wal = threading.Event()
    second_busy_timeout = threading.Event()

    class TrackedConnection(sqlite3.Connection):
        def execute(self, sql, *args, **kwargs):
            if synchronize_wal and sql == "PRAGMA busy_timeout=15000;":
                if first_wal.is_set():
                    second_busy_timeout.set()
            if sql == "PRAGMA journal_mode=WAL;":
                wal_calls.append(self)
                if synchronize_wal and len(wal_calls) == 1:
                    first_wal.set()
                    assert second_busy_timeout.wait(timeout=5)
            if fail_setup and sql == "PRAGMA foreign_keys=ON;":
                raise sqlite3.OperationalError("synthetic setup failure")
            return super().execute(sql, *args, **kwargs)

    def connect(*args, **kwargs):
        conn = original_connect(*args, factory=TrackedConnection, **kwargs)
        connections.append(conn)
        return conn

    monkeypatch.setattr(sqlite3, "connect", connect)
    return connections, wal_calls, first_wal


def assert_closed(connection):
    with pytest.raises(sqlite3.ProgrammingError, match="closed database"):
        connection.execute("SELECT 1")


def test_ledger_operations_close_connections(tmp_path, monkeypatch):
    connections, _, _ = track_connections(monkeypatch)
    ledger = SQLiteLedger(tmp_path / "ledger.db")
    asyncio.run(ledger.init_db())
    asyncio.run(ledger.list_snapshots())
    assert len(connections) == 2
    for connection in connections:
        assert_closed(connection)


def test_connection_context_commits_and_rolls_back_then_closes(tmp_path, monkeypatch):
    connections, _, _ = track_connections(monkeypatch)
    ledger = SQLiteLedger(tmp_path / "ledger.db")
    with ledger._connect() as conn:
        conn.execute("CREATE TABLE example (value INTEGER)")
        conn.execute("INSERT INTO example VALUES (1)")
    assert_closed(connections[-1])

    with pytest.raises(ValueError, match="abort"):
        with ledger._connect() as conn:
            conn.execute("INSERT INTO example VALUES (2)")
            raise ValueError("abort")
    assert_closed(connections[-1])

    with ledger._connect() as conn:
        assert [row[0] for row in conn.execute("SELECT value FROM example")] == [1]
    assert_closed(connections[-1])


def test_connection_closes_when_pragma_setup_fails(tmp_path, monkeypatch):
    connections, _, _ = track_connections(monkeypatch, fail_setup=True)
    ledger = SQLiteLedger(tmp_path / "ledger.db")
    with pytest.raises(sqlite3.OperationalError, match="synthetic setup failure"):
        with ledger._connect():
            pytest.fail("should not reach transaction")
    assert_closed(connections[0])


def test_concurrent_connections_initialize_wal_once(tmp_path, monkeypatch):
    connections, wal_calls, first_wal = track_connections(monkeypatch, synchronize_wal=True)
    ledger = SQLiteLedger(tmp_path / "ledger.db")

    def read():
        with ledger._connect() as conn:
            return conn.execute("PRAGMA journal_mode;").fetchone()[0]

    with ThreadPoolExecutor(max_workers=2) as pool:
        first = pool.submit(read)
        assert first_wal.wait(timeout=5)
        second = pool.submit(read)
        assert first.result(timeout=10) == second.result(timeout=10) == "wal"
    assert len(wal_calls) == 1
    for connection in connections:
        assert_closed(connection)
