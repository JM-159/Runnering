"""Sync runs, races, profile details, daily heart rate, sleep and overnight HRV from Garmin Connect into data/garmin.json.

The Runnering dev server runs this when you press Sync. It signs in with the token
that garmin-mcp-auth saved (~/.garminconnect, or $GARMINTOKENS), so it never
asks for or stores your password. It only reads from Garmin.

When .env holds SUPABASE_URL and SUPABASE_SECRET_KEY, every run, every race, the
profile and every day of heart rate and sleep are also saved to the runs, races,
profile and daily_health tables in that Supabase project.

Prints one line of JSON describing the result, for the dev server to pass on.
Exit code 0 means the data file was written.
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import re
import statistics
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Any

RUN_TYPES = {
    "running", "treadmill_running", "trail_running", "track_running", "indoor_running",
    "virtual_run", "street_running", "ultra_run", "obstacle_run",
}
INDOOR_TYPES = {"treadmill_running", "indoor_running", "virtual_run"}

# Garmin's fastest split inside each activity, by Runnering effort key.
SPLIT_FIELDS = {
    "1k": "fastestSplit_1000", "1mi": "fastestSplit_1609", "5k": "fastestSplit_5000",
    "10k": "fastestSplit_10000", "half": "fastestSplit_21098", "full": "fastestSplit_42195",
}
EFFORT_KM = {"1k": 1, "1mi": 1.609344, "5k": 5, "10k": 10, "half": 21.0975, "full": 42.195}

# Garmin's training-effect label -> Runnering run type.
EFFECT_KIND = {
    "RECOVERY": "recovery", "AEROBIC_BASE": "easy", "TEMPO": "tempo",
    "LACTATE_THRESHOLD": "tempo", "THRESHOLD": "tempo", "VO2MAX": "intervals",
    "ANAEROBIC_CAPACITY": "intervals", "SPEED": "intervals", "SPRINT": "intervals",
}

WEATHER_PER_SYNC = 80  # weather is one request per run, so the first sync spreads it out
SPLITS_PER_SYNC = 20  # runs given per-km laps and walk breaks per sync: two requests per run
CALENDAR_MONTHS_BACK = 6
CALENDAR_MONTHS_AHEAD = 12
HEALTH_DAYS_FIRST = 365  # daily heart rate and sleep: how far back the first sync reaches
HEALTH_DAYS_AGAIN = 28  # later syncs re-read the last four weeks, as the watch can upload late
HEALTH_CHUNK_DAYS = 28  # Garmin answers at most 28 days per request


class SyncError(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


def num(value: Any) -> float | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    return float(value)


def classify_error(err: Exception) -> SyncError:
    name = type(err).__name__
    text = str(err)
    if "TooManyRequests" in name or "429" in text or "427" in text:
        return SyncError("rate_limited", "Garmin is limiting requests right now. Wait a while, then press Sync again.")
    if "Authentication" in name or "401" in text or "403" in text:
        return SyncError("signin", "Garmin sign-in has expired. Run the Garmin sign-in command again, then press Sync.")
    if "Connection" in name or "Timeout" in name:
        return SyncError("network", "Couldn't reach Garmin Connect. Check your internet connection, then press Sync again.")
    return SyncError("failed", f"Sync failed: {name}: {text[:200]}")


def login():
    from garminconnect import Garmin

    tokens = os.path.expanduser(os.environ.get("GARMINTOKENS") or "~/.garminconnect")
    if not os.path.isfile(os.path.join(tokens, "garmin_tokens.json")):
        raise SyncError("signin", "Garmin isn't signed in on this PC yet. Run the Garmin sign-in command, then press Sync.")
    garmin = Garmin()
    try:
        garmin.login(tokens)
    except Exception as err:  # noqa: BLE001 - classified for the user
        raise classify_error(err) from err
    return garmin


# ---- runs -------------------------------------------------------------------

def fetch_activities(garmin, known_ids: set[str]) -> list[dict]:
    """Newest first. Stops after the first page that reaches runs already saved."""
    out: list[dict] = []
    start, page = 0, 100
    while start < 10000:
        batch = garmin.get_activities(start, page) or []
        out.extend(batch)
        if len(batch) < page or any(str(a.get("activityId")) in known_ids for a in batch):
            break
        start += page
        time.sleep(0.3)
    return out


def to_run(a: dict) -> dict | None:
    type_key = (a.get("activityType") or {}).get("typeKey") or ""
    if type_key not in RUN_TYPES or a.get("activityId") is None:
        return None
    meters = num(a.get("distance")) or 0
    timer = num(a.get("duration")) or 0
    moving = num(a.get("movingDuration")) or timer
    if meters < 200 or moving <= 0:
        return None
    km = meters / 1000
    indoor = type_key in INDOOR_TYPES

    efforts: dict[str, int] = {}
    for key, field in SPLIT_FIELDS.items():
        split = num(a.get(field))
        if split and split > 0:
            efforts[key] = round(split)
        elif key in ("half", "full") and EFFORT_KM[key] - 0.05 <= km <= EFFORT_KM[key] * 1.08:
            # Race-length runs without a split: the whole run at its average pace.
            efforts[key] = round(moving / km * EFFORT_KM[key])

    zones = [num(a.get(f"hrTimeInZone_{i}")) for i in range(1, 6)]
    hr = num(a.get("averageHR"))
    max_hr = num(a.get("maxHR"))
    cadence = num(a.get("averageRunningCadenceInStepsPerMinute"))
    stride = num(a.get("avgStrideLength"))  # centimetres
    gct = num(a.get("avgGroundContactTime"))
    vert = num(a.get("avgVerticalOscillation"))
    elev = num(a.get("elevationGain"))
    vo2 = num(a.get("vO2MaxValue"))

    return {
        "id": f"g{a['activityId']}",
        "start": (a.get("startTimeLocal") or "")[:16].replace(" ", "T"),
        "name": (a.get("activityName") or "").strip() or ("Treadmill run" if indoor else "Run"),
        "place": "Treadmill" if indoor else ((a.get("locationName") or "").strip() or "Outdoor"),
        "surface": "treadmill" if indoor else "outdoor",
        "kind": "easy",  # set by classify()
        "distanceKm": round(km, 2),
        "movingSec": round(moving),
        "elapsedSec": round(num(a.get("elapsedDuration")) or timer),
        "timerSec": round(timer),
        "avgHr": round(hr) if hr else None,
        "maxHr": round(max_hr) if max_hr else None,
        "cadence": round(cadence) if cadence else None,
        "strideM": round(stride / 100, 2) if stride else None,
        "gctMs": round(gct) if gct else None,
        "vertOscCm": round(vert, 1) if vert else None,
        "elevGainM": None if indoor or elev is None else round(elev),
        "tempC": None,
        "calories": round(num(a.get("calories")) or 0),
        "zones": [round(z or 0) for z in zones] if any(zones) else None,
        "vo2max": vo2,
        "efforts": efforts,
        "effect": a.get("trainingEffectLabel"),
        "event": (a.get("eventType") or {}).get("typeKey"),
    }


def classify(runs: list[dict], today: dt.date) -> None:
    """Pick a Runnering run type from Garmin's labels, plus a 'long run' rule."""
    cutoff = (today - dt.timedelta(days=180)).isoformat()
    recent = [r["distanceKm"] for r in runs if r["start"] >= cutoff] or [r["distanceKm"] for r in runs]
    long_km = max(10.0, 1.6 * statistics.median(recent)) if recent else 10.0
    for r in runs:
        if r.get("event") == "race":
            r["kind"] = "race"
            continue
        kind = EFFECT_KIND.get(r.get("effect") or "", "easy")
        if kind in ("easy", "tempo", "recovery") and r["distanceKm"] >= long_km:
            kind = "long"
        r["kind"] = kind


def lap_of(lap: dict) -> dict | None:
    """One lap of Garmin's splits (usually a kilometre), in the app's shape."""
    meters = num(lap.get("distance"))
    sec = num(lap.get("duration"))
    if not meters or meters < 20 or not sec:
        return None
    hr, max_hr = num(lap.get("averageHR")), num(lap.get("maxHR"))
    cadence = num(lap.get("averageRunCadence"))
    gain, loss = num(lap.get("elevationGain")), num(lap.get("elevationLoss"))
    gap = num(lap.get("avgGradeAdjustedSpeed"))  # metres per second, as if the lap were flat
    return {
        "km": round(meters / 1000, 3),
        "sec": round(sec, 1),
        "movingSec": round(num(lap.get("movingDuration")) or sec, 1),
        "hr": round(hr) if hr else None,
        "maxHr": round(max_hr) if max_hr else None,
        "cadence": round(cadence) if cadence else None,
        "gainM": round(gain) if gain is not None else None,
        "lossM": round(loss) if loss is not None else None,
        "gapSec": round(1000 / gap, 1) if gap and gap > 0 else None,  # grade-adjusted pace, seconds per km
    }


def gmt(value: Any) -> dt.datetime | None:
    try:
        return dt.datetime.fromisoformat(str(value))
    except ValueError:
        return None


def walks_of(data: dict) -> list[dict] | None:
    """Where you walked or stood still in a run, from Garmin's run/walk detection (its typed splits).

    Each is the distance and time into the run where it started (by the watch), how far and
    how long it lasted, and your heart rate. None when the run has no run/walk detection.
    """
    parts = [s for s in data.get("splits") or [] if isinstance(s, dict) and str(s.get("type", "")).startswith("RWD_")]
    parts = [(gmt(s.get("startTimeGMT")), s) for s in parts]
    parts = sorted((p for p in parts if p[0]), key=lambda p: p[0])
    if not parts:
        return None
    start = parts[0][0]
    km = 0.0
    out = []
    for when, s in parts:
        meters = num(s.get("distance")) or 0
        sec = num(s.get("duration")) or 0
        if s["type"] in ("RWD_WALK", "RWD_STAND") and sec > 0:
            hr = num(s.get("averageHR"))
            out.append({
                "atKm": round(km, 3),
                "atSec": round((when - start).total_seconds()),
                "km": round(meters / 1000, 3),
                "sec": round(sec, 1),
                "hr": round(hr) if hr else None,
                "stand": s["type"] == "RWD_STAND",
            })
        km += meters / 1000
    return out


def add_splits(garmin, runs: list[dict]) -> int:
    """Per-km laps (with climb, descent and grade-adjusted pace) and walk breaks for runs that
    don't have them yet: races first, for race reviews, then the newest runs, for run analyses.
    At most SPLITS_PER_SYNC runs a sync, so older runs fill in over a few syncs.
    Returns how many runs got either."""
    added = 0
    order = [r for r in runs if r.get("kind") == "race"] + [r for r in runs if r.get("kind") != "race"]
    for r in order:
        if added >= SPLITS_PER_SYNC:
            break
        if not re.fullmatch(r"g\d+", r["id"]):
            continue
        if r.get("splits") and "walks" in r:
            continue
        got = False
        if not r.get("splits"):
            try:
                data = garmin.get_activity_splits(int(r["id"][1:])) or {}
                laps = [x for x in (lap_of(lap) for lap in data.get("lapDTOs") or [] if isinstance(lap, dict)) if x]
                if laps:
                    r["splits"] = laps
                    got = True
            except Exception:  # noqa: BLE001 - try again with the next sync
                pass
            time.sleep(0.3)
        if "walks" not in r:
            try:
                walks = walks_of(garmin.get_activity_typed_splits(int(r["id"][1:])) or {})
                if walks is not None:
                    r["walks"] = walks
                    got = True
            except Exception:  # noqa: BLE001 - try again with the next sync
                pass
            time.sleep(0.3)
        added += got
    return added


def add_weather(garmin, runs: list[dict]) -> tuple[int, int]:
    """Start temperature from Garmin's weather record, newest runs first."""
    todo = [r for r in runs if r["surface"] == "outdoor" and r.get("tempC") is None and not r.get("weatherTried")]
    todo.sort(key=lambda r: r["start"], reverse=True)
    found = 0
    for r in todo[:WEATHER_PER_SYNC]:
        try:
            weather = garmin.get_activity_weather(r["id"][1:]) or {}
        except Exception as err:  # noqa: BLE001
            if classify_error(err).code == "rate_limited":
                break
            r["weatherTried"] = True
            continue
        r["weatherTried"] = True
        fahrenheit = num(weather.get("temp")) if isinstance(weather, dict) else None
        if fahrenheit is not None:
            r["tempC"] = round((fahrenheit - 32) * 5 / 9)
            found += 1
        time.sleep(0.25)
    remaining = sum(1 for r in runs if r["surface"] == "outdoor" and r.get("tempC") is None and not r.get("weatherTried"))
    return found, remaining


# ---- races ------------------------------------------------------------------

def months(start: dt.date, end: dt.date):
    y, m = start.year, start.month
    while (y, m) <= (end.year, end.month):
        yield y, m
        y, m = (y + 1, 1) if m == 12 else (y, m + 1)


def shift_months(d: dt.date, n: int) -> dt.date:
    total = d.year * 12 + d.month - 1 + n
    return dt.date(total // 12, total % 12 + 1, 1)


def race_km(item: dict) -> float | None:
    target = item.get("completionTarget") or {}
    scale = {"meter": 0.001, "kilometer": 1.0, "mile": 1.609344, "yard": 0.0009144}.get(target.get("unit"))
    value = num(target.get("value"))
    if target.get("unitType") == "distance" and value and scale:
        return round(value * scale, 1)
    title = (item.get("title") or "").lower()
    if "half" in title:
        return 21.1
    if "marathon" in title:
        return 42.2
    match = re.search(r"(\d+(?:\.\d+)?)\s*k\b", title)
    return float(match.group(1)) if match else None


def goal_seconds(garmin, item: dict) -> int | None:
    event_id, uuid = item.get("id"), item.get("shareableEventUuid")
    if event_id is not None:
        path = f"/calendar-service/event/{event_id}"
    elif uuid:
        path = f"/calendar-service/event/{uuid}/shareable"
    else:
        return None
    try:
        detail = garmin.connectapi(path) or {}
    except Exception:  # noqa: BLE001 - a missing goal shouldn't stop the sync
        return None
    goal = ((detail.get("eventCustomization") or {}).get("customGoal") or {}) if isinstance(detail, dict) else {}
    value = num(goal.get("value"))
    if goal.get("unitType") == "time" and goal.get("unit") == "second" and value:
        return round(value)
    return None


def race_run(race: dict, runs: list[dict]) -> dict | None:
    """The run that was this race: tagged as a race in Garmin, or the longest run that day."""
    same_day = [r for r in runs if r["start"][:10] == race["date"]]
    flagged = [r for r in same_day if r.get("event") == "race"]
    pool = flagged or [r for r in same_day if not race["distanceKm"] or r["distanceKm"] >= race["distanceKm"] * 0.9]
    return max(pool, key=lambda r: r["distanceKm"]) if pool else None


def fetch_races(garmin, runs: list[dict], existing: list[dict], today: dt.date) -> list[dict]:
    first = shift_months(today, -CALENDAR_MONTHS_BACK)
    last = shift_months(today, CALENDAR_MONTHS_AHEAD)
    window = (first.isoformat(), (shift_months(last, 1) - dt.timedelta(days=1)).isoformat())
    # Races outside the window are kept from earlier syncs; inside it, Garmin is the truth.
    races = {r["id"]: r for r in existing if not (window[0] <= r["date"] <= window[1])}

    for year, month in months(first, last):
        try:
            data = garmin.get_scheduled_workouts(year, month) or {}
        except Exception as err:  # noqa: BLE001
            if classify_error(err).code == "rate_limited":
                raise classify_error(err) from err
            continue
        for item in data.get("calendarItems") or []:
            if item.get("itemType") != "event":
                continue
            date, title = item.get("date"), (item.get("title") or "").strip()
            if not date or not title:
                continue
            rid = "g-" + re.sub(r"[^a-z0-9]+", "-", f"{date}-{title}".lower()).strip("-")
            if rid in races:
                continue  # Garmin lists subscribed events twice
            location = re.sub(r",\s*[A-Z]{2}$", "", (item.get("location") or "").strip())
            race = {
                "id": rid,
                "name": title,
                "date": date,
                "startTime": ((item.get("eventTimeLocal") or {}).get("startTimeHhMm") or "")[:5],
                "location": location,
                "distanceKm": race_km(item) or 0,
                "goalSec": None,
                "priority": "A" if item.get("primaryEvent") else "B",
                "status": "upcoming",
                "resultSec": None,
            }
            race["goalSec"] = goal_seconds(garmin, item)
            races[rid] = race
        time.sleep(0.2)

    for race in races.values():
        if race["date"] < today.isoformat():
            run = race_run(race, runs)
            if run:
                run["kind"] = "race"
            race["runId"] = run["id"] if run else None
            race["resultSec"] = (run.get("timerSec") or run["movingSec"]) if run else None
            race["status"] = "completed" if run else "upcoming"  # past without a result: Runnering asks for one
    return sorted(races.values(), key=lambda r: r["date"])


# ---- profile ----------------------------------------------------------------

def fetch_profile(garmin, runs: list[dict], today: dt.date) -> dict:
    profile: dict[str, Any] = {}
    try:
        name = garmin.get_full_name()
        if name:
            profile["name"] = name.strip()
    except Exception:  # noqa: BLE001
        pass
    try:
        data = (garmin.get_user_profile() or {}).get("userData") or {}
        sex = {"MALE": "male", "FEMALE": "female"}.get(str(data.get("gender") or "").upper())
        if sex:
            profile["sex"] = sex
        if data.get("birthDate"):
            profile["dob"] = data["birthDate"]
        if num(data.get("weight")):
            profile["weightKg"] = round(data["weight"] / 1000, 1)  # Garmin stores grams
        if num(data.get("height")):
            profile["heightCm"] = round(data["height"])
        system = data.get("measurementSystem")
        if system:
            profile["units"] = "km" if system == "metric" else "mi"
        first_day = ((data.get("firstDayOfWeek") or {}).get("dayName") or "").lower()
        if first_day in ("sunday", "monday"):
            profile["weekStart"] = 0 if first_day == "sunday" else 1
    except Exception:  # noqa: BLE001
        pass
    for back in range(7):
        day = (today - dt.timedelta(days=back)).isoformat()
        try:
            metrics = ((garmin.get_rhr_day(day) or {}).get("allMetrics") or {}).get("metricsMap") or {}
            values = metrics.get("WELLNESS_RESTING_HEART_RATE") or []
            value = num(values[0].get("value")) if values else None
        except Exception:  # noqa: BLE001
            value = None
        if value:
            profile["restingHr"] = round(value)
            break
    observed = [r["maxHr"] for r in runs if r.get("maxHr")]
    if observed:
        profile["maxHr"] = max(observed)  # highest heart rate seen in a run
    return profile


# ---- daily heart rate and sleep ---------------------------------------------

def whole(value: Any) -> int | None:
    n = num(value)
    return round(n) if n is not None else None


HRV_FIELDS = ("hrv", "hrvWeek", "hrvLow", "hrvHigh", "hrvStatus")


def fetch_hrv(garmin, start: dt.date, end: dt.date) -> dict[str, dict] | None:
    """Overnight HRV by day: last night's average, the 7-day average, the runner's normal range
    (Garmin's balanced baseline) and Garmin's status. None when Garmin couldn't be asked."""
    rows = None
    try:
        data = garmin.get_hrv_data_range(start.isoformat(), end.isoformat())
        if isinstance(data, dict):
            rows = data.get("hrvSummaries")
    except Exception:  # noqa: BLE001 - an older endpoint or library: ask day by day below
        rows = None
    if rows is None:
        rows = []
        day = start
        try:
            while day <= end:
                one = garmin.get_hrv_data(day.isoformat()) or {}
                if isinstance(one, dict) and one.get("hrvSummary"):
                    rows.append(one["hrvSummary"])
                day += dt.timedelta(days=1)
                time.sleep(0.1)
        except Exception:  # noqa: BLE001 - HRV is extra: keep what was saved before
            return None
    out: dict[str, dict] = {}
    for row in rows or []:
        if not isinstance(row, dict) or not row.get("calendarDate"):
            continue
        base = row.get("baseline") or {}
        out[row["calendarDate"]] = {
            "hrv": whole(row.get("lastNightAvg")),
            "hrvWeek": whole(row.get("weeklyAvg")),
            "hrvLow": whole(base.get("balancedLow")),
            "hrvHigh": whole(base.get("balancedUpper")),
            "hrvStatus": row.get("status") or None,  # BALANCED, UNBALANCED, LOW, POOR, or NONE while Garmin learns the baseline
        }
    return out


def fetch_health(garmin, existing: list[dict], today: dt.date, full: bool) -> tuple[list[dict], str]:
    """One entry per day: resting, low and high heart rate, the sleep that ended that morning,
    and that night's HRV.

    Days before the window read here are kept from earlier syncs. Inside it,
    Garmin is the truth, so a day Garmin no longer has is dropped. Returns the
    days, oldest first, and the first day of the window that was read.
    """
    days = {d["date"]: d for d in existing if isinstance(d, dict) and d.get("date")}
    oldest = today - dt.timedelta(days=HEALTH_DAYS_FIRST - 1)
    if full or not days:
        first = oldest
    else:
        # The last four weeks, or back to the last day saved when the PC hasn't synced for longer.
        latest = dt.date.fromisoformat(max(days))
        first = max(oldest, min(today - dt.timedelta(days=HEALTH_DAYS_AGAIN - 1), latest))
    heart: dict[str, dict] = {}
    sleep: dict[str, dict] = {}
    hrv: dict[str, dict] = {}
    hrv_ok = True
    start = first
    while start <= today:
        end = min(start + dt.timedelta(days=HEALTH_CHUNK_DAYS - 1), today)
        try:
            for row in garmin.get_daily_heart_rate_stats(start.isoformat(), end.isoformat()) or []:
                if row.get("calendarDate"):
                    heart[row["calendarDate"]] = row.get("values") or {}
            for row in garmin.get_sleep_daily(start.isoformat(), end.isoformat()) or []:
                if row.get("calendarDate"):
                    sleep[row["calendarDate"]] = row.get("values") or {}
        except Exception as err:  # noqa: BLE001 - classified for the user; earlier days are kept
            raise classify_error(err) from err
        nights = fetch_hrv(garmin, start, end) if hrv_ok else None
        if nights is None:
            hrv_ok = False
        else:
            hrv.update(nights)
        start = end + dt.timedelta(days=1)
        time.sleep(0.2)

    before = dict(days)
    days = {k: v for k, v in days.items() if k < first.isoformat()}
    for date in sorted(set(heart) | set(sleep) | set(hrv)):
        h, s = heart.get(date, {}), sleep.get(date, {})
        # When HRV couldn't be read this time, keep what an earlier sync saved.
        v = hrv.get(date, {}) if hrv_ok else {k: before.get(date, {}).get(k) for k in HRV_FIELDS}
        day = {
            "date": date,
            "restingHr": whole(h.get("restingHR")),
            "lowHr": whole(h.get("wellnessMinAvgHR")),
            "highHr": whole(h.get("wellnessMaxAvgHR")),
            "sleepScore": whole(s.get("sleepScore")),
            "sleepQuality": s.get("sleepScoreQuality") or None,  # EXCELLENT, GOOD, FAIR or POOR
            "sleepSec": whole(s.get("totalSleepTimeInSeconds")),
            **{k: v.get(k) for k in HRV_FIELDS},
        }
        if any(day[k] is not None for k in ("restingHr", "lowHr", "highHr", "sleepScore", "sleepSec", "hrv")):
            days[date] = day
    return sorted(days.values(), key=lambda d: d["date"]), first.isoformat()


# ---- Supabase ---------------------------------------------------------------

ENV_FILE = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), ".env")
PUSH_BATCH = 500


def read_env_file(path: str = ENV_FILE) -> dict[str, str]:
    """KEY=value lines from Runnering's .env, which holds the Supabase key and is never committed."""
    values: dict[str, str] = {}
    try:
        with open(path, encoding="utf-8-sig") as fh:
            for line in fh:
                line = line.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                key, value = line.split("=", 1)
                values[key.strip()] = value.strip().strip("\"'")
    except OSError:
        pass
    return values


def supabase_settings() -> tuple[str, str] | None:
    """The project URL and secret key, or None while Supabase isn't set up."""
    env = read_env_file()
    url = (os.environ.get("SUPABASE_URL") or env.get("SUPABASE_URL") or "").rstrip("/")
    key = os.environ.get("SUPABASE_SECRET_KEY") or env.get("SUPABASE_SECRET_KEY") or ""
    return (url, key) if url and key else None


def supabase_row(run: dict, synced_at: str) -> dict:
    """One run as a row of the runs table."""
    return {
        "id": run["id"],
        "garmin_activity_id": int(run["id"][1:]),
        "start_local": run["start"],
        "name": run["name"],
        "place": run["place"],
        "surface": run["surface"],
        "kind": run["kind"],
        "distance_km": run["distanceKm"],
        "moving_sec": run["movingSec"],
        "elapsed_sec": run.get("elapsedSec"),
        "timer_sec": run.get("timerSec"),
        "avg_hr": run.get("avgHr"),
        "max_hr": run.get("maxHr"),
        "cadence_spm": run.get("cadence"),
        "stride_m": run.get("strideM"),
        "ground_contact_ms": run.get("gctMs"),
        "vertical_oscillation_cm": run.get("vertOscCm"),
        "elevation_gain_m": run.get("elevGainM"),
        "temp_c": run.get("tempC"),
        "calories": run.get("calories"),
        "hr_zone_sec": run.get("zones"),
        "vo2max": run.get("vo2max"),
        "efforts": run.get("efforts") or {},
        "training_effect": run.get("effect"),
        "event_type": run.get("event"),
        "splits": run.get("splits"),
        "walks": run.get("walks"),
        "synced_at": synced_at,
    }


def race_row(race: dict, synced_at: str) -> dict:
    """One race as a row of the races table."""
    return {
        "id": race["id"],
        "name": race["name"],
        "race_date": race["date"],
        "start_time": race.get("startTime") or None,
        "location": race.get("location") or None,
        "distance_km": race.get("distanceKm") or None,  # 0 means Garmin gave no distance
        "goal_sec": race.get("goalSec"),
        "priority": race.get("priority") or "B",
        "status": race.get("status") or "upcoming",
        "result_sec": race.get("resultSec"),
        "run_id": race.get("runId"),
        "synced_at": synced_at,
    }


PROFILE_COLUMNS = {
    "name": "name", "sex": "sex", "dob": "birth_date", "heightCm": "height_cm", "weightKg": "weight_kg",
    "restingHr": "resting_hr", "maxHr": "max_hr", "units": "units",
}


def health_row(day: dict, synced_at: str) -> dict:
    """One day of heart rate and sleep as a row of the daily_health table."""
    return {
        "day": day["date"],
        "resting_hr": day.get("restingHr"),
        "low_hr": day.get("lowHr"),
        "high_hr": day.get("highHr"),
        "sleep_score": day.get("sleepScore"),
        "sleep_quality": day.get("sleepQuality"),
        "sleep_sec": day.get("sleepSec"),
        "hrv": day.get("hrv"),
        "hrv_week": day.get("hrvWeek"),
        "hrv_low": day.get("hrvLow"),
        "hrv_high": day.get("hrvHigh"),
        "hrv_status": day.get("hrvStatus"),
        "synced_at": synced_at,
    }


HRV_COLUMNS = ("hrv", "hrv_week", "hrv_low", "hrv_high", "hrv_status")


def profile_row(profile: dict, synced_at: str) -> dict | None:
    """The profile as the one row of the profile table, or None when Garmin returned nothing.

    Only details Garmin returned this time are included, so one it skipped
    (say, no resting heart rate this week) keeps its saved value.
    """
    row: dict[str, Any] = {
        column: profile[field] for field, column in PROFILE_COLUMNS.items() if profile.get(field) not in (None, "")
    }
    if profile.get("weekStart") in (0, 1):
        row["week_starts_on"] = "monday" if profile["weekStart"] == 1 else "sunday"
    if not row:
        return None
    return {"id": 1, **row, "synced_at": synced_at}


class Supabase:
    """The few REST calls the sync needs, made with the secret key from .env."""

    def __init__(self, url: str, key: str):
        self.url = url
        self.headers = {"apikey": key, "Content-Type": "application/json", "Prefer": "return=minimal"}
        if key.startswith("eyJ"):  # an older service_role key is a JWT and also goes here
            self.headers["Authorization"] = f"Bearer {key}"

    def call(self, method: str, path: str, body: Any = None, prefer: str = "") -> None:
        headers = dict(self.headers)
        if prefer:
            headers["Prefer"] = f"{prefer},return=minimal"
        data = json.dumps(body).encode("utf-8") if body is not None else None
        request = urllib.request.Request(f"{self.url}/rest/v1/{path}", data=data, headers=headers, method=method)
        try:
            with urllib.request.urlopen(request, timeout=60) as response:
                response.read()
        except urllib.error.HTTPError as err:
            detail = err.read().decode("utf-8", "replace")
            try:
                detail = json.loads(detail).get("message") or detail
            except (ValueError, AttributeError):
                pass
            if err.code in (401, 403):
                raise SyncError("supabase", "the key in .env wasn't accepted. Copy the secret key again from Supabase (Project Settings, API Keys).") from err
            if err.code == 404:
                raise SyncError("supabase", f"this Supabase project has no {path.split('?')[0]} table.") from err
            raise SyncError("supabase", f"Supabase answered {err.code}: {str(detail)[:160]}") from err
        except (urllib.error.URLError, TimeoutError, OSError) as err:
            raise SyncError("supabase", "couldn't reach Supabase. Check your internet connection.") from err

    def upsert(self, table: str, rows: list[dict], key: str = "id") -> None:
        for i in range(0, len(rows), PUSH_BATCH):
            self.call("POST", f"{table}?on_conflict={key}", rows[i:i + PUSH_BATCH], prefer="resolution=merge-duplicates")

    def delete_others(self, table: str, keep: list[str], key: str = "id", since: str | None = None) -> None:
        """Remove rows whose key isn't in keep; with since, only rows whose key is since or later."""
        quoted = ",".join('"' + k.replace('"', '') + '"' for k in keep)
        window = f"&{key}=gte.{urllib.parse.quote(since)}" if since else ""
        self.call("DELETE", f"{table}?{key}=not.in.({urllib.parse.quote(quoted, safe=',')}){window}")


def push_to_supabase(
    runs: list[dict], races: list[dict], profile: dict, health: list[dict], health_from: str | None, synced_at: str,
) -> tuple[int, int, bool, int] | None:
    """Save every run, race, the profile and every day of heart rate and sleep to Supabase.

    health_from is the first day this sync read heart rate and sleep for, or
    None when they weren't read. Returns (runs saved, races saved, profile
    saved, days saved), or None while Supabase isn't set up.
    """
    settings = supabase_settings()
    if not settings:
        return None
    db = Supabase(*settings)
    run_rows = [supabase_row(r, synced_at) for r in runs if re.fullmatch(r"g\d+", r["id"])]
    # A runs table from before race splits or walk breaks were synced has no column for them:
    # save the rest.
    optional = ["splits", "walks"]
    while True:
        try:
            db.upsert("runs", run_rows)
            break
        except SyncError as err:
            missing = next((c for c in optional if f"'{c}'" in err.message or f'"{c}"' in err.message), None)
            if not missing:
                missing = next((c for c in optional if c in err.message), None)
            if not missing:
                raise
            optional.remove(missing)
            run_rows = [{k: v for k, v in row.items() if k != missing} for row in run_rows]
    # Runs go first: a finished race points at its run.
    saved_runs = {row["id"] for row in run_rows}
    race_rows = [race_row(r, synced_at) for r in races if str(r.get("id", "")).startswith("g-")]
    for row in race_rows:
        if row["run_id"] not in saved_runs:
            row["run_id"] = None
    db.upsert("races", race_rows)
    # Garmin's calendar is the truth for races, so ones removed there go here too.
    # An empty list is more likely a hiccup than an empty calendar, so it removes nothing.
    if race_rows:
        db.delete_others("races", [row["id"] for row in race_rows])
    me = profile_row(profile, synced_at)
    if me:
        db.upsert("profile", [me])
    health_rows = [health_row(d, synced_at) for d in health]
    try:
        db.upsert("daily_health", health_rows, key="day")
    except SyncError as err:
        # A daily_health table from before HRV was synced has no columns for it: save the rest.
        if "hrv" not in err.message:
            raise
        health_rows = [{k: v for k, v in row.items() if k not in HRV_COLUMNS} for row in health_rows]
        db.upsert("daily_health", health_rows, key="day")
    # Inside the window just read, Garmin is the truth: a day it no longer has goes here too.
    # Older days stay, so Supabase keeps them even if this PC's copy is ever started over.
    window = [row["day"] for row in health_rows if health_from and row["day"] >= health_from]
    if window:
        db.delete_others("daily_health", window, key="day", since=health_from)
    return len(run_rows), len(race_rows), me is not None, len(health_rows)


# ---- main -------------------------------------------------------------------

def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--out", required=True, help="path of the JSON file to write")
    parser.add_argument("--full", action="store_true", help="re-download every activity")
    parser.add_argument("--source", default="manual", choices=["manual", "scheduled"],
                        help="who started the sync; recorded in last-sync.json")
    return parser.parse_args()


def write_status(out_path: str, source: str, result: dict) -> None:
    """Record this attempt in last-sync.json, so failed automatic syncs show up in the app."""
    folder = os.path.dirname(os.path.abspath(out_path))
    try:
        os.makedirs(folder, exist_ok=True)
        with open(os.path.join(folder, "last-sync.json"), "w", encoding="utf-8") as fh:
            json.dump({"at": dt.datetime.now().astimezone().isoformat(timespec="seconds"), "source": source, **result}, fh)
    except OSError:
        pass


def main(args: argparse.Namespace) -> dict:
    today = dt.date.today()

    existing: dict = {}
    if os.path.isfile(args.out) and not args.full:
        try:
            with open(args.out, encoding="utf-8") as fh:
                existing = json.load(fh)
        except (OSError, ValueError):
            existing = {}
    old_runs = {r["id"]: r for r in existing.get("runs", []) if isinstance(r, dict) and r.get("id")}

    warnings: list[str] = []
    try:
        garmin = login()
        activities = fetch_activities(garmin, {rid[1:] for rid in old_runs})
    except SyncError:
        raise
    except Exception as err:  # noqa: BLE001
        raise classify_error(err) from err

    runs = dict(old_runs)
    added = 0
    for activity in activities:
        run = to_run(activity)
        if not run:
            continue
        before = runs.get(run["id"])
        if before:
            run["tempC"] = before.get("tempC")
            if before.get("splits"):
                run["splits"] = before["splits"]
            if "walks" in before:
                run["walks"] = before["walks"]
            if before.get("weatherTried"):
                run["weatherTried"] = True
        else:
            added += 1
        runs[run["id"]] = run
    run_list = sorted(runs.values(), key=lambda r: r["start"], reverse=True)
    classify(run_list, today)

    weather_found, weather_left = add_weather(garmin, run_list)

    try:
        races = fetch_races(garmin, run_list, existing.get("races", []), today)
    except SyncError as err:
        races = existing.get("races", [])
        warnings.append(f"Races weren't updated: {err.message}")
    try:
        splits_added = add_splits(garmin, run_list)
    except Exception:  # noqa: BLE001 - splits are extra: the rest of the sync still counts
        splits_added = 0
        warnings.append("Per-km laps weren't downloaded this time.")
    profile = fetch_profile(garmin, run_list, today)
    health_from: str | None = None
    try:
        health, health_from = fetch_health(garmin, existing.get("health", []), today, args.full)
    except SyncError as err:
        health = existing.get("health", [])
        warnings.append(f"Heart rate and sleep weren't updated: {err.message}")

    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    payload = {
        "version": 1,
        "syncedAt": dt.datetime.now().astimezone().isoformat(timespec="seconds"),
        "runs": run_list,
        "races": races,
        "profile": profile,
        "health": health,
    }
    tmp = f"{args.out}.{os.getpid()}.tmp"  # per process: a scheduled and a manual sync may overlap
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(payload, fh, ensure_ascii=False, indent=1)
    os.replace(tmp, args.out)

    # The local file is saved either way; Supabase is a copy.
    supabase_runs = supabase_races = supabase_profile = supabase_health = None
    try:
        saved = push_to_supabase(run_list, races, profile, health, health_from, payload["syncedAt"])
        if saved:
            supabase_runs, supabase_races, supabase_profile, supabase_health = saved
    except SyncError as err:
        warnings.append(f"Your data wasn't fully saved to Supabase: {err.message}")

    return {
        "ok": True,
        "newRuns": added,
        "totalRuns": len(run_list),
        "races": len(races),
        "healthDays": len(health),
        "weatherAdded": weather_found,
        "weatherLeft": weather_left,
        "splitsAdded": splits_added,
        "supabaseRuns": supabase_runs,
        "supabaseRaces": supabase_races,
        "supabaseProfile": supabase_profile,
        "supabaseHealth": supabase_health,
        "warnings": warnings,
    }


if __name__ == "__main__":
    cli = parse_args()
    try:
        outcome = main(cli)
    except SyncError as err:
        outcome = {"ok": False, "error": err.code, "message": err.message}
    except Exception as err:  # noqa: BLE001
        e = classify_error(err)
        outcome = {"ok": False, "error": e.code, "message": e.message}
    write_status(cli.out, cli.source, outcome)
    print(json.dumps(outcome))  # prints nothing under pythonw, which has no console
    sys.exit(0 if outcome["ok"] else 1)
