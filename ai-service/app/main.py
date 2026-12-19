"""WorkTrace AI service.

Runs the extraction worker in the background and exposes a health endpoint.
The service never creates confirmed commitments; it only proposes items for human review.
"""
import asyncio
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI

from app.api.assistant import router as assistant_router
from app.api.health import router as health_router
from app.api.worker import router as worker_router
from app.config import settings
from app.worker.runner import worker_loop

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")


@asynccontextmanager
async def lifespan(_: FastAPI):
    stop = asyncio.Event()
    task = asyncio.create_task(worker_loop(stop)) if settings.worker_enabled else None
    yield
    stop.set()
    if task:
        await task


app = FastAPI(title="WorkTrace AI service", version="0.2.0", docs_url="/docs", redoc_url=None, lifespan=lifespan)
app.include_router(health_router)
app.include_router(assistant_router)
app.include_router(worker_router)
