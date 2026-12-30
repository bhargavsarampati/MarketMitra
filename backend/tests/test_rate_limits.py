"""Groq quota regressions; no live requests or provider quota required."""
import io
import json
import os
from pathlib import Path
import sys
import unittest
from unittest.mock import patch
from urllib.error import HTTPError

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import groq_cloud as groq


class RateLimits(unittest.TestCase):
    def setUp(self):
        groq._limits.clear()
        self.addCleanup(groq._limits.clear)

    def test_duration_and_retry_headers(self):
        for value, expected in (("1m2.5s", 62.5), ("2h3m4s", 7384), ("500ms", .5),
                                ("2d", 172800), ("12.2", 12.2), ("nan", 0),
                                ("inf", 0), ("-1", 0), ("bad", 0), (None, 0)):
            with self.subTest(value=value):
                self.assertEqual(groq.duration(value), expected)
        self.assertEqual(groq.retry_delay({"Retry-After": "12.2"}, None), 13)
        self.assertEqual(groq.retry_delay({}, "Rate limit. Please try again in 2m4.5s."), 125)
        self.assertEqual(groq.retry_delay({}, "Please try again in 0.25s. Visit the limits page."), 1)
        self.assertEqual(groq.retry_delay({}, {"unexpected": "object"}), 60)
        self.assertEqual(groq.retry_delay({"Retry-After": "NaN"}, None), 60)
        with patch("groq_cloud.time.time", return_value=0):
            self.assertEqual(groq.retry_delay({"Retry-After": "Thu, 01 Jan 1970 00:01:00 GMT"}, None), 60)
        self.assertEqual(groq.retry_delay({"retry-after": "1", "X-RateLimit-Remaining-Requests": "0",
                                          "X-RateLimit-Reset-Requests": "2h"}, None), 7200)

    @patch("groq_cloud.time.monotonic", return_value=100)
    def test_token_reset_and_request_day_limits(self, clock):
        groq.record_usage("model", {"X-RateLimit-Remaining-Tokens": "2000",
                                   "X-RateLimit-Reset-Tokens": "1m2.5s",
                                   "X-RateLimit-Remaining-Requests": "20",
                                   "X-RateLimit-Reset-Requests": "23h"}, {"usage": {"total_tokens": 1800}})
        # Remaining already accounts for this response; no double subtraction.
        self.assertEqual(groq.quota_wait("model", 1500), 0)
        with self.assertRaises(groq.Problem) as limited:
            groq.quota_wait("model", 2500)
        self.assertEqual(limited.exception.retry_after, 63)
        clock.return_value = 163
        self.assertEqual(groq.quota_wait("model", 2500), 0)
        groq.record_usage("model", {"x-ratelimit-remaining-requests": "0",
                                   "x-ratelimit-reset-requests": "2h"}, {})
        with self.assertRaises(groq.Problem) as limited:
            groq.quota_wait("model", 1)
        self.assertEqual(limited.exception.retry_after, 7200)
        clock.return_value += 7201
        self.assertEqual(groq.quota_wait("model", 1), 0)

    @patch.dict(os.environ, GROQ_API_KEY="test-quota", GROQ_MODEL=groq.TEXT)
    @patch("groq_cloud.time.sleep")
    @patch("groq_cloud.time.monotonic", return_value=100)
    @patch("groq_cloud.request.urlopen")
    def test_body_delay_blocks_upstream_and_never_replays(self, url, clock, sleep):
        body = json.dumps({"error": {"code": "rate_limit_exceeded",
                                    "message": "Please try again in 1m2.5s. Organization private-org."}})
        url.side_effect = HTTPError("test", 429, "busy", {}, io.BytesIO(body.encode()))
        for _ in range(2):
            with self.assertRaises(groq.Problem) as limited:
                groq.infer(["draft"], "test", 200)
            self.assertEqual(limited.exception.status, 429)
            self.assertEqual(limited.exception.retry_after, 63)
            self.assertNotIn("private-org", str(limited.exception))
        self.assertEqual(url.call_count, 1)
        sleep.assert_not_called()
        clock.return_value += 64
        url.side_effect = None
        url.return_value = io.BytesIO(json.dumps({"choices": [{"finish_reason": "stop",
            "message": {"content": '{"draft":"ok"}'}}]}).encode())
        self.assertEqual(groq.infer(["draft"], "test", 200), {"draft": "ok"})
        self.assertEqual(url.call_count, 2)

    @patch("groq_cloud.time.monotonic", return_value=100)
    def test_quota_does_not_leak_between_models_or_keys(self, clock):
        key_a = (hash("key-a"), "model-a")
        groq.record_usage(key_a, {"x-ratelimit-remaining-tokens": "0", "x-ratelimit-reset-tokens": "30s"}, {})
        with self.assertRaises(groq.Problem):
            groq.quota_wait(key_a, 1)
        self.assertEqual(groq.quota_wait((hash("key-b"), "model-a"), 1), 0)
        self.assertEqual(groq.quota_wait((hash("key-a"), "model-b"), 1), 0)
        groq.record_usage("invalid", {"x-ratelimit-remaining-tokens": "NaN"}, {})
        self.assertEqual(groq.quota_wait("invalid", 1), 0)

    @patch("groq_cloud.time.monotonic", return_value=100)
    def test_proactive_quota_gate_does_not_sleep_or_call_provider(self, clock):
        payload = dict(model="model", messages=[{"content": "prompt"}], max_completion_tokens=1000)
        groq.record_usage((hash("test-key"), "model"), {"x-ratelimit-remaining-tokens": "900",
                          "x-ratelimit-reset-tokens": "45s"}, {})
        with patch("groq_cloud.request.urlopen") as url, patch("groq_cloud.time.sleep") as sleep:
            with self.assertRaises(groq.Problem) as limited:
                groq.call("/chat/completions", "test-key", payload)
        self.assertEqual(limited.exception.retry_after, 45)
        url.assert_not_called()
        sleep.assert_not_called()

    @patch("groq_cloud.time.sleep")
    @patch("groq_cloud.request.urlopen", side_effect=TimeoutError("private connection details"))
    def test_ambiguous_completion_timeout_does_not_spend_quota_on_replays(self, url, sleep):
        payload = dict(model="model", messages=[{"content": "prompt"}], max_completion_tokens=1000)
        with self.assertRaises(groq.Problem) as failure:
            groq.call("/chat/completions", "test-key", payload)
        self.assertEqual(failure.exception.status, 504)
        self.assertNotIn("private connection details", str(failure.exception))
        self.assertEqual(url.call_count, 1)
        sleep.assert_not_called()
