"""MongoDB connection management."""

from motor.motor_asyncio import AsyncIOMotorClient, AsyncIOMotorDatabase

from app.config import settings

_client: AsyncIOMotorClient | None = None
_database: AsyncIOMotorDatabase | None = None


async def connect_to_mongo() -> None:
    """Open the connection pool and verify the database is reachable."""
    global _client, _database
    _client = AsyncIOMotorClient(
        settings.mongodb_url,
        serverSelectionTimeoutMS=5000,
        connectTimeoutMS=5000,
        socketTimeoutMS=15000,
        maxIdleTimeMS=60000,
        waitQueueTimeoutMS=10000,
        retryWrites=True,
    )
    _database = _client[settings.database_name]
    await _client.admin.command("ping")


async def close_mongo_connection() -> None:
    """Close the connection pool when the application shuts down."""
    global _client, _database
    if _client is not None:
        _client.close()
    _client = None
    _database = None


def get_database() -> AsyncIOMotorDatabase:
    """Return the active database handle for use inside route functions."""
    if _database is None:
        raise RuntimeError("Database is not connected. Did the app start correctly?")
    return _database
