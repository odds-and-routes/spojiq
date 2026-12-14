#!/usr/bin/env python3
"""Check and mirror the latest Czech GTFS release for SpojIQ.

Uses only Python's standard library. The mirrored archive is stored as a GitHub
Release asset (not committed to the Pages branch), so visitors do not download
it on every visit. Route planning itself uses the Transitous/MOTIS API.
"""
from __future__ import annotations

import csv
import datetime as dt
import io
import json
import os
import re
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
import zipfile
from collections import Counter
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
STATUS_PATH = ROOT / "data" / "schedule-status.json"
UPSTREAM_REPO = "tangero/jizdni-rady-czech-republic"
CACHE_RELEASE_TAG = "schedules-current"
INTERNAL_RELEASE_TITLE = "Interní data jízdních řádů"
INTERNAL_RELEASE_NOTES = "Technický archiv jízdních řádů pro aktualizace SpojIQ. Verze aplikace najdeš v hlavních vydáních."
USER_AGENT = "SpojIQ-GTFS-Monitor/2.0 (+GitHub Actions; open-source non-commercial project)"


def utc_now() -> dt.datetime:
    return dt.datetime.now(dt.timezone.utc)


def iso_utc(value: dt.datetime | None = None) -> str:
    return (value or utc_now()).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def load_status() -> dict[str, Any]:
    try:
        return json.loads(STATUS_PATH.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {"schemaVersion": 1}


def write_status(data: dict[str, Any]) -> None:
    STATUS_PATH.parent.mkdir(parents=True, exist_ok=True)
    tmp = STATUS_PATH.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    tmp.replace(STATUS_PATH)


def request_json(url: str, token: str = "") -> dict[str, Any]:
    headers = {
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": USER_AGENT,
    }
    if token:
        headers["Authorization"] = f"Bearer {token}"
    req = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(req, timeout=45) as response:
        return json.loads(response.read().decode("utf-8"))


def request_download(url: str, path: Path) -> None:
    # The upstream release asset is public. Do not send the Actions token through
    # GitHub's redirect to the external release-asset CDN.
    headers = {"User-Agent": USER_AGENT, "Accept": "application/octet-stream"}
    req = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(req, timeout=120) as response, path.open("wb") as out:
        while True:
            block = response.read(1024 * 1024)
            if not block:
                break
            out.write(block)


def find_asset(release: dict[str, Any]) -> dict[str, Any]:
    assets = release.get("assets") or []
    candidates = [a for a in assets if str(a.get("name", "")).lower().endswith(".zip")]
    candidates.sort(key=lambda a: ("gtfs-cz-" not in str(a.get("name", "")), -int(a.get("size") or 0)))
    if not candidates:
        raise RuntimeError("V posledním vydání českých jízdních řádů není ZIP soubor.")
    return candidates[0]


def date_from_gtfs(value: str) -> dt.date | None:
    try:
        return dt.datetime.strptime(value.strip(), "%Y%m%d").date()
    except (ValueError, AttributeError):
        try:
            return dt.date.fromisoformat(value.strip())
        except (ValueError, AttributeError):
            return None


def locate_member(names: list[str], filename: str) -> str | None:
    # Prefer the official merged directory, but allow a future harmless folder rename.
    candidates = [name for name in names if name.replace("\\", "/").lower().endswith("/merged/" + filename.lower())]
    if not candidates:
        candidates = [name for name in names if name.replace("\\", "/").lower().endswith("/" + filename.lower())]
    return sorted(candidates, key=len)[0] if candidates else None


def csv_rows(zf: zipfile.ZipFile, member: str):
    raw = zf.open(member, "r")
    text = io.TextIOWrapper(raw, encoding="utf-8-sig", newline="")
    return csv.DictReader(text)


def inspect_gtfs(zip_path: Path) -> dict[str, Any]:
    with zipfile.ZipFile(zip_path) as zf:
        names = zf.namelist()
        required = {key: locate_member(names, f"{key}.txt") for key in ("agency", "stops", "routes", "trips", "calendar")}
        missing = [key for key, path in required.items() if not path]
        if missing:
            raise RuntimeError("ZIP neobsahuje povinné merged soubory: " + ", ".join(missing))
        if not (locate_member(names, "stop_times.txt") or locate_member(names, "stop_times.txt.gz")):
            raise RuntimeError("ZIP neobsahuje stop_times.txt ani stop_times.txt.gz.")

        agency_count = sum(1 for _ in csv_rows(zf, required["agency"]))
        stop_count = sum(1 for _ in csv_rows(zf, required["stops"]))
        route_count = sum(1 for _ in csv_rows(zf, required["routes"]))

        calendar_rows: list[dict[str, Any]] = []
        min_start: dt.date | None = None
        max_end: dt.date | None = None
        for row in csv_rows(zf, required["calendar"]):
            service_id = row.get("service_id")
            start = date_from_gtfs(row.get("start_date", ""))
            end = date_from_gtfs(row.get("end_date", ""))
            if not service_id or not start or not end:
                continue
            days = {weekday for weekday in range(7) if row.get(("monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday")[weekday], "0") == "1"}
            calendar_rows.append({"service_id": service_id, "start": start, "end": end, "days": days})
            min_start = min(min_start, start) if min_start else start
            max_end = max(max_end, end) if max_end else end

        exception_member = locate_member(names, "calendar_dates.txt")
        exceptions: dict[dt.date, dict[str, int]] = {}
        if exception_member:
            for row in csv_rows(zf, exception_member):
                service_id = row.get("service_id")
                date = date_from_gtfs(row.get("date", ""))
                try:
                    exception_type = int(row.get("exception_type", "0"))
                except ValueError:
                    continue
                if service_id and date and exception_type in (1, 2):
                    exceptions.setdefault(date, {})[service_id] = exception_type
                    # Added service can extend the active date range; a removal exception cannot.
                    if exception_type == 1:
                        min_start = min(min_start, date) if min_start else date
                        max_end = max(max_end, date) if max_end else date

        trip_counts: Counter[str] = Counter()
        for row in csv_rows(zf, required["trips"]):
            service_id = row.get("service_id")
            if service_id:
                trip_counts[service_id] += 1

        now = dt.datetime.now().astimezone().date()
        active_next_14: list[dict[str, Any]] = []
        for offset in range(14):
            day = now + dt.timedelta(days=offset)
            active = set()
            for row in calendar_rows:
                if row["start"] <= day <= row["end"] and day.weekday() in row["days"]:
                    active.add(row["service_id"])
            for service_id, exception_type in exceptions.get(day, {}).items():
                if exception_type == 1:
                    active.add(service_id)
                else:
                    active.discard(service_id)
            active_trip_count = sum(trip_counts.get(service_id, 0) for service_id in active)
            active_next_14.append({"date": day.isoformat(), "activeServices": len(active), "activeTrips": active_trip_count})

        formal_end = max_end.isoformat() if max_end else None
        formal_start = min_start.isoformat() if min_start else None
        today_trip_count = active_next_14[0]["activeTrips"] if active_next_14 else 0
        next_three_ok = all(row["activeTrips"] > 0 for row in active_next_14[:3])
        return {
            "agencies": agency_count,
            "stops": stop_count,
            "routes": route_count,
            "trips": sum(trip_counts.values()),
            "calendarValidFrom": formal_start,
            "formalValidThrough": formal_end,
            "activeTripsToday": today_trip_count,
            "activeTripsNext14Days": active_next_14,
            "nextThreeDaysHaveService": next_three_ok,
            "archiveBytes": zip_path.stat().st_size,
        }


def gh_run(args: list[str], env: dict[str, str]) -> subprocess.CompletedProcess[str]:
    return subprocess.run(["gh", *args], cwd=ROOT, env=env, text=True, capture_output=True, timeout=180)


def keep_internal_release_hidden(repo: str, token: str) -> None:
    """Keep the timetable mirror as a draft, away from public app releases."""
    env = os.environ.copy()
    env["GH_TOKEN"] = token
    env["GITHUB_TOKEN"] = token
    env["GH_REPO"] = repo
    check = gh_run(["release", "view", CACHE_RELEASE_TAG, "--repo", repo], env)
    if check.returncode != 0:
        return
    edit = gh_run([
        "release", "edit", CACHE_RELEASE_TAG,
        "--repo", repo,
        "--draft",
        "--title", INTERNAL_RELEASE_TITLE,
        "--notes", INTERNAL_RELEASE_NOTES,
    ], env)
    if edit.returncode != 0:
        raise RuntimeError("Nepodařilo se přesunout technický archiv mezi drafty: " + (edit.stderr or edit.stdout)[-1200:])


def sync_release_asset(repo: str, token: str, archive_path: Path, asset_name: str, source_tag: str) -> str:
    env = os.environ.copy()
    env["GH_TOKEN"] = token
    env["GITHUB_TOKEN"] = token
    env["GH_REPO"] = repo

    check = gh_run(["release", "view", CACHE_RELEASE_TAG, "--repo", repo], env)
    if check.returncode != 0:
        create = gh_run([
            "release", "create", CACHE_RELEASE_TAG, str(archive_path),
            "--repo", repo,
            "--draft",
            "--title", INTERNAL_RELEASE_TITLE,
            "--notes", INTERNAL_RELEASE_NOTES
        ], env)
        if create.returncode != 0:
            raise RuntimeError("Nepodařilo se vytvořit GitHub Release: " + (create.stderr or create.stdout)[-1200:])
    else:
        # Keep the timetable archive as a draft so it does not clutter the
        # public Releases page, which is reserved for user-facing app versions.
        edit = gh_run([
            "release", "edit", CACHE_RELEASE_TAG,
            "--repo", repo,
            "--draft",
            "--title", INTERNAL_RELEASE_TITLE,
            "--notes", INTERNAL_RELEASE_NOTES,
        ], env)
        if edit.returncode != 0:
            raise RuntimeError("Nepodařilo se skrýt technický archiv mezi drafty: " + (edit.stderr or edit.stdout)[-1200:])
        upload = gh_run(["release", "upload", CACHE_RELEASE_TAG, str(archive_path), "--repo", repo, "--clobber"], env)
        if upload.returncode != 0:
            raise RuntimeError("Nepodařilo se nahrát archiv do GitHub Releases: " + (upload.stderr or upload.stdout)[-1200:])

    # Keep one current ZIP in our mirror release, not a new 40–100 MB asset each day.
    try:
        release = request_json(f"https://api.github.com/repos/{repo}/releases/tags/{CACHE_RELEASE_TAG}", token)
        keep_ids = {asset.get("id") for asset in release.get("assets", []) if asset.get("name") == asset_name}
        for asset in release.get("assets", []):
            if asset.get("id") not in keep_ids:
                delete_url = f"https://api.github.com/repos/{repo}/releases/assets/{asset['id']}"
                req = urllib.request.Request(delete_url, method="DELETE", headers={
                    "Authorization": f"Bearer {token}",
                    "Accept": "application/vnd.github+json",
                    "X-GitHub-Api-Version": "2022-11-28",
                    "User-Agent": USER_AGENT,
                })
                try:
                    with urllib.request.urlopen(req, timeout=30):
                        pass
                except Exception:
                    # A stale older asset is harmless; do not fail publishing the current copy.
                    pass
        return release.get("html_url") or f"https://github.com/{repo}/releases/tag/{CACHE_RELEASE_TAG}"
    except Exception:
        return f"https://github.com/{repo}/releases/tag/{CACHE_RELEASE_TAG}"


def main() -> int:
    status = load_status()
    status.setdefault("schemaVersion", 1)
    status["lastCheckedAt"] = iso_utc()
    status["upstreamRepository"] = UPSTREAM_REPO
    status["cacheReleaseTag"] = CACHE_RELEASE_TAG
    token = os.environ.get("GITHUB_TOKEN") or os.environ.get("GH_TOKEN") or ""
    repo = os.environ.get("GITHUB_REPOSITORY", "").strip()
    if not token or not repo:
        status["warning"] = "Synchronizace archivu se spouští automaticky v GitHub Actions po nahrání projektu."
        status["lastCheckResult"] = "not-running-in-github-actions"
        write_status(status)
        print("No GitHub Actions credentials; wrote informational status only.")
        return 0

    try:
        keep_internal_release_hidden(repo, token)
        latest = request_json(f"https://api.github.com/repos/{UPSTREAM_REPO}/releases/latest", token)
        source_tag = latest.get("tag_name") or latest.get("name") or "unknown"
        published_at = latest.get("published_at")
        asset = find_asset(latest)
        asset_name = asset["name"]
        same_source = status.get("sourceRelease") == source_tag
        already_cached = status.get("cachedReleaseTag") == source_tag and status.get("cacheAssetName") == asset_name

        if same_source and already_cached:
            status["lastCheckResult"] = "unchanged"
            warning = None
            formal_end = date_from_gtfs(status.get("formalValidThrough", ""))
            today = dt.datetime.now().astimezone().date()
            if formal_end and formal_end < today:
                warning = f"Kalendářní rozsah uloženého GTFS skončil {formal_end.isoformat()}; nové vydání zdroje zatím není dostupné."
            elif formal_end and (formal_end - today).days <= 30:
                warning = f"Kalendářní rozsah uloženého GTFS končí {formal_end.isoformat()} (za {(formal_end - today).days} dní); kontroluji nové vydání každý večer."
            elif published_at:
                try:
                    age = (utc_now() - dt.datetime.fromisoformat(published_at.replace("Z", "+00:00"))).days
                    if age > 14:
                        warning = f"Zdroj zatím nevydal nové GTFS; poslední vydání je staré {age} dní. Kontrola probíhá denně."
                except ValueError:
                    pass
            status["warning"] = warning
            print(f"Dataset {source_tag} is unchanged; download skipped.")
            write_status(status)
            return 0

        with tempfile.TemporaryDirectory(prefix="spojiq-gtfs-") as temp_dir:
            archive_path = Path(temp_dir) / asset_name
            print(f"Downloading {asset_name} ({asset.get('size', 0)} bytes) from {UPSTREAM_REPO}…")
            request_download(asset["browser_download_url"], archive_path)
            if archive_path.stat().st_size < 100_000:
                raise RuntimeError("Stažený archiv je podezřele malý – nebudu přepisovat poslední dobrou kopii.")
            metrics = inspect_gtfs(archive_path)
            if metrics["stops"] < 1000 or metrics["trips"] < 10000:
                raise RuntimeError("GTFS validace neprošla: počet zastávek nebo jízd je neočekávaně nízký.")
            release_url = sync_release_asset(repo, token, archive_path, asset_name, source_tag)

        status.update(metrics)
        status.update({
            "sourceRelease": source_tag,
            "sourcePublishedAt": published_at,
            "sourceReleaseUrl": latest.get("html_url"),
            "sourceAssetName": asset_name,
            "sourceAssetBytes": asset.get("size"),
            "cachedReleaseTag": source_tag,
            "cacheAssetName": asset_name,
            "cacheReleaseUrl": release_url,
            "cacheUpdatedAt": iso_utc(),
            "serviceWindowCheckedAt": iso_utc(),
            "lastCheckResult": "updated",
            "warning": None if metrics["nextThreeDaysHaveService"] else "Kalendář neobsahuje aktivní spoje pro každý z následujících tří dnů; ověř platnost konkrétního data."
        })
        print(f"Updated cached schedule: {source_tag}; {metrics['stops']} stops, {metrics['trips']} trips.")
        write_status(status)
        return 0
    except Exception as exc:  # Keep GitHub Pages deployable even if upstream is briefly unavailable.
        status["lastCheckResult"] = "error"
        status["warning"] = str(exc)[:900]
        status["lastErrorAt"] = iso_utc()
        print(f"WARNING: schedule refresh failed; retaining last good archive: {exc}", file=sys.stderr)
        write_status(status)
        return 0


if __name__ == "__main__":
    raise SystemExit(main())
