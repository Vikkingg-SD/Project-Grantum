from collections import deque
from threading import Lock
from time import monotonic


class SlidingWindowLimiter:
    """Thread-safe in-memory per-key sliding-window rate limiter."""

    def __init__(self, max_requests: int, window_seconds: int = 60):
        self.max_requests = max_requests
        self.window_seconds = window_seconds
        self._lock = Lock()
        self._buckets: dict[str, deque[float]] = {}

    def check(self, key: str) -> tuple[bool, int]:
        now = monotonic()
        cutoff = now - self.window_seconds
        with self._lock:
            bucket = self._buckets.get(key)
            if bucket is not None:
                # Refresh insertion order so active keys remain at the tail for LRU eviction.
                del self._buckets[key]
                self._buckets[key] = bucket
            else:
                bucket = deque()
                self._buckets[key] = bucket
            while bucket and bucket[0] <= cutoff:
                bucket.popleft()
            if len(bucket) >= self.max_requests:
                retry_after = max(1, int(self.window_seconds - (now - bucket[0])) + 1)
                return False, retry_after
            bucket.append(now)
            if len(self._buckets) > 4096:
                stale = [k for k, q in self._buckets.items() if not q or q[-1] <= cutoff]
                for k in stale:
                    del self._buckets[k]
                while len(self._buckets) > 4096:
                    oldest_key = next(iter(self._buckets))
                    del self._buckets[oldest_key]
            return True, 0
