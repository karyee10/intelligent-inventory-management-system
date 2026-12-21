"""A database that stops answering is reported in words, not as a hang or a bare error."""

from fastapi import APIRouter
from fastapi.testclient import TestClient
from pymongo.errors import NetworkTimeout, ServerSelectionTimeoutError, WaitQueueTimeoutError

from app.main import app

router = APIRouter()


@router.get("/_test/db-timeout")
async def _read_times_out():
    raise NetworkTimeout("timed out")


@router.post("/_test/db-timeout")
async def _write_times_out():
    raise NetworkTimeout("timed out")


@router.post("/_test/db-unreachable")
async def _no_server():
    raise ServerSelectionTimeoutError("no servers")


@router.post("/_test/db-busy")
async def _pool_full():
    raise WaitQueueTimeoutError("pool")


app.include_router(router)
client = TestClient(app, raise_server_exceptions=False)


def test_a_read_that_times_out_says_try_again():
    response = client.get("/_test/db-timeout")
    assert response.status_code == 503
    assert response.json()["detail"] == "The database did not answer in time. Please try again."


def test_a_write_that_times_out_warns_it_may_have_been_saved():
    for path in ("/_test/db-timeout", "/_test/db-unreachable", "/_test/db-busy"):
        response = client.post(path)
        assert response.status_code == 503, path
        assert "may or may not have been saved" in response.json()["detail"]
