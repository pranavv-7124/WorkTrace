from dataclasses import asdict

from fastapi import APIRouter

from app.config import settings
from app.llm.status import check_llm

router = APIRouter()


@router.get("/health")
async def health() -> dict:
    """The service is UP when it runs; DEGRADED when it runs but its language model can't be used."""
    llm = await check_llm(settings)
    overall = "UP" if llm.status == "UP" else "DEGRADED"
    return {"status": overall, "service": "worktrace-ai", "components": {"llm": asdict(llm)}}
