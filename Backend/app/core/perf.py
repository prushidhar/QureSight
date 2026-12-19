from collections import deque
from datetime import datetime, timezone
import threading
import time
from typing import Any


class PerformanceMonitor:
    """Thread-safe lightweight in-process HTTP latency & status telemetry collector."""

    def __init__(self, window_size: int = 500) -> None:
        self._lock = threading.Lock()
        self._started_monotonic = time.monotonic()
        self._started_at = datetime.now(timezone.utc)
        self._total_requests = 0
        self._status_2xx = 0
        self._status_4xx = 0
        self._status_5xx = 0
        self._latencies_ms: deque[float] = deque(maxlen=window_size)
        self._route_stats: dict[str, dict[str, float | int]] = {}

    def record(self, method: str, path: str, status_code: int, duration_ms: float) -> None:
        key = f"{method.upper()} {path}"
        with self._lock:
            self._total_requests += 1
            if 200 <= status_code < 400:
                self._status_2xx += 1
            elif 400 <= status_code < 500:
                self._status_4xx += 1
            elif status_code >= 500:
                self._status_5xx += 1
            self._latencies_ms.append(float(duration_ms))

            entry = self._route_stats.get(key)
            if entry is None:
                self._route_stats[key] = {
                    "count": 1,
                    "total_ms": float(duration_ms),
                    "max_ms": float(duration_ms),
                    "errors": 1 if status_code >= 500 else 0,
                }
            else:
                entry["count"] = int(entry["count"]) + 1
                entry["total_ms"] = float(entry["total_ms"]) + float(duration_ms)
                entry["max_ms"] = max(float(entry["max_ms"]), float(duration_ms))
                if status_code >= 500:
                    entry["errors"] = int(entry["errors"]) + 1

    def get_snapshot(self) -> dict[str, Any]:
        with self._lock:
            samples = sorted(self._latencies_ms)
            count = len(samples)
            avg_ms = round(sum(samples) / count, 2) if count else 0.0
            p95_idx = min(count - 1, int(count * 0.95)) if count else 0
            p95_ms = round(samples[p95_idx], 2) if count else 0.0
            max_ms = round(samples[-1], 2) if count else 0.0

            top_routes = []
            for route, st in sorted(
                self._route_stats.items(),
                key=lambda item: int(item[1]["count"]),
                reverse=True,
            )[:12]:
                cnt = int(st["count"])
                top_routes.append(
                    {
                        "route": route,
                        "count": cnt,
                        "avgMs": round(float(st["total_ms"]) / cnt, 2) if cnt else 0.0,
                        "maxMs": round(float(st["max_ms"]), 2),
                        "errors": int(st["errors"]),
                    }
                )

            return {
                "startedAt": self._started_at.isoformat(),
                "uptimeSeconds": round(time.monotonic() - self._started_monotonic, 1),
                "totalRequests": self._total_requests,
                "status2xx3xx": self._status_2xx,
                "status4xx": self._status_4xx,
                "status5xx": self._status_5xx,
                "windowSamples": count,
                "avgLatencyMs": avg_ms,
                "p95LatencyMs": p95_ms,
                "maxLatencyMs": max_ms,
                "topRoutes": top_routes,
            }


perf_monitor = PerformanceMonitor()
