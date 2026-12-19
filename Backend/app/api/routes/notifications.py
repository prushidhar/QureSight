import uuid
from typing import List
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from sqlalchemy import delete, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import enforce_user_rate_limit, get_current_user
from app.core.config import settings
from app.core.database import get_db
from app.models.notification import Notification
from app.models.user import User
from app.schemas.notification import NotificationCreate, NotificationResponse, SAFE_NOTIF_ID_RE

router = APIRouter(
    prefix="/notifications",
    tags=["Notifications"],
)


def _validate_notif_id(notif_id: str) -> str:
    cleaned = (notif_id or "").strip()
    if not SAFE_NOTIF_ID_RE.match(cleaned):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Invalid notification identifier.",
        )
    return cleaned


@router.get("", response_model=List[NotificationResponse])
async def get_user_notifications(
    request: Request,
    response: Response,
    limit: int = Query(default=50, ge=1, le=100),
    offset: int = Query(default=0, ge=0, le=5000),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    rl_headers = await enforce_user_rate_limit(
        request, current_user, bucket_name="notifications_read", limit=settings.RATE_LIMIT_PATIENT_RW_PER_MIN
    )
    for k, v in rl_headers.items():
        response.headers[k] = v

    query = (
        select(Notification)
        .where(Notification.user_id == current_user.id)
        .order_by(Notification.created_at.desc())
        .offset(offset)
        .limit(limit)
    )
    result = await db.execute(query)
    return result.scalars().all()


@router.post("", response_model=NotificationResponse, status_code=status.HTTP_201_CREATED)
async def create_notification(
    request: Request,
    response: Response,
    payload: NotificationCreate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    rl_headers = await enforce_user_rate_limit(
        request, current_user, bucket_name="notifications_write", limit=settings.RATE_LIMIT_PATIENT_RW_PER_MIN
    )
    for k, v in rl_headers.items():
        response.headers[k] = v

    notif_id = payload.id or f"notif-{uuid.uuid4().hex[:8]}"
    existing = (await db.execute(select(Notification).where(Notification.id == notif_id))).scalar_one_or_none()
    if existing is not None:
        if existing.user_id != current_user.id:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Access denied")
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Notification ID already exists")

    new_notif = Notification(
        id=notif_id,
        user_id=current_user.id,
        title=payload.title,
        category=payload.category,
        message=payload.message,
        action_url=payload.actionUrl,
    )
    db.add(new_notif)
    await db.commit()
    await db.refresh(new_notif)
    return new_notif


@router.patch("/{notif_id}/read", status_code=status.HTTP_200_OK)
async def mark_notification_read(
    notif_id: str,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    clean_id = _validate_notif_id(notif_id)
    notif = (await db.execute(select(Notification).where(Notification.id == clean_id))).scalar_one_or_none()
    if notif is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Notification not found")
    if notif.user_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Access denied")
    notif.is_read = True
    await db.commit()
    return {"status": "success"}


@router.patch("/read-all", status_code=status.HTTP_200_OK)
async def mark_all_read(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    query = (
        update(Notification)
        .where(Notification.user_id == current_user.id)
        .values(is_read=True)
    )
    await db.execute(query)
    await db.commit()
    return {"status": "success"}


@router.delete("/{notif_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_notification(
    notif_id: str,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    clean_id = _validate_notif_id(notif_id)
    notif = (await db.execute(select(Notification).where(Notification.id == clean_id))).scalar_one_or_none()
    if notif is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Notification not found")
    if notif.user_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Access denied")
    await db.delete(notif)
    await db.commit()
    return None


@router.delete("", status_code=status.HTTP_204_NO_CONTENT)
async def clear_all_notifications(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    query = delete(Notification).where(Notification.user_id == current_user.id)
    await db.execute(query)
    await db.commit()
    return None
