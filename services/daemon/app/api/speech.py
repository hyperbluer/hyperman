"""Speech-to-Text (STT) configuration and audio transcription API (v0.3.0 P1-4)."""

from __future__ import annotations

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile, status
from sqlalchemy.orm import Session

from app.api.auth import require_auth
from app.api.ws import event_hub
from app.core.speech import (
    get_public_speech_config,
    save_speech_config,
    transcribe_audio_bytes,
)
from app.db.database import get_db
from app.schemas import SpeechConfigResponse, SpeechConfigUpdate, SpeechTranscribeResponse

router = APIRouter(
    prefix="/api/v1/speech",
    tags=["speech"],
    dependencies=[Depends(require_auth)],
)


@router.get("/config", response_model=SpeechConfigResponse)
def get_speech_config(db: Session = Depends(get_db)) -> SpeechConfigResponse:
    return SpeechConfigResponse(**get_public_speech_config(db))


@router.put("/config", response_model=SpeechConfigResponse)
async def update_speech_config(
    payload: SpeechConfigUpdate,
    db: Session = Depends(get_db),
) -> SpeechConfigResponse:
    try:
        updated = save_speech_config(
            db,
            mode=payload.mode,
            provider_id=payload.provider_id,
            api_base=payload.api_base,
            model=payload.model,
            language=payload.language,
            api_key=payload.api_key,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    await event_hub.broadcast("settings.updated", {"scope": "speech"})
    return SpeechConfigResponse(**updated)


@router.post("/transcribe", response_model=SpeechTranscribeResponse)
async def transcribe_speech_upload(
    file: UploadFile = File(...),
    language: str | None = Form(default=None),
    db: Session = Depends(get_db),
) -> SpeechTranscribeResponse:
    raw = await file.read()
    res = await transcribe_audio_bytes(
        db,
        raw,
        filename=file.filename or "voice.webm",
        language=language,
    )
    return SpeechTranscribeResponse(**res)
