#!/usr/bin/env python3
"""Operator monitor for the journal VPS.

Runs once per timer tick. Collects the problems it can see, compares them
with the previous run, and mails only what changed: new problems and
recoveries. Every run pings Healthchecks (or its /fail URL when a problem
is open), so a host that stops running this at all is reported from outside.

Settings come from the environment (EnvironmentFile, root-only):
SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD, MAIL_FROM, MAIL_TO,
HC_URL (optional, https only), MONITOR_CERT_MIN_DAYS (default 14),
MONITOR_DISK_MAX_PCT (default 85).

Other services on the same host are watched through two space-separated
lists, so their names stay out of this repository:
MONITOR_EXTRA_HEALTH_URLS (each must answer 200) and MONITOR_EXTRA_CERT_HOSTS.
"""

import json
import os
import shutil
import smtplib
import socket
import ssl
import subprocess
import sys
import time
import urllib.error
import urllib.request
from email.message import EmailMessage
from pathlib import Path

STATE = Path(os.environ.get("STATE_DIRECTORY", "/var/lib/engender-monitor")) / "open.json"
HOST = socket.gethostname()

HTTP_CHECKS = [
    # (name, url, accepted status codes)
    ("journal release.json", "https://journal.engender.app/release.json", {200}),
    ("stats dashboard", "https://stats.engender.app/gc/", {200, 303}),
] + [(url, url, {200}) for url in os.environ.get("MONITOR_EXTRA_HEALTH_URLS", "").split()]
CERT_HOSTS = ["journal.engender.app", "stats.engender.app"] + os.environ.get("MONITOR_EXTRA_CERT_HOSTS", "").split()


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def http_status(url):
    opener = urllib.request.build_opener(NoRedirect)
    req = urllib.request.Request(url, headers={"User-Agent": "engender-monitor"})
    try:
        with opener.open(req, timeout=10) as r:
            return r.status, r.read(4096)
    except urllib.error.HTTPError as e:
        return e.code, b""


def cert_days_left(host):
    ctx = ssl.create_default_context()
    with socket.create_connection((host, 443), timeout=10) as sock:
        with ctx.wrap_socket(sock, server_hostname=host) as tls:
            not_after = tls.getpeercert()["notAfter"]
    return (ssl.cert_time_to_seconds(not_after) - time.time()) / 86400


def collect():
    problems = {}
    for name, url, ok in HTTP_CHECKS:
        try:
            status, body = http_status(url)
            if status not in ok:
                problems[f"http:{name}"] = f"{name}: HTTP {status} from {url}"
            elif url.endswith("release.json"):
                json.loads(body)
        except Exception as e:  # noqa: BLE001 - any failure is the finding
            problems[f"http:{name}"] = f"{name}: {type(e).__name__}: {e}"

    min_days = float(os.environ.get("MONITOR_CERT_MIN_DAYS", "14"))
    for host in CERT_HOSTS:
        try:
            days = cert_days_left(host)
            if days < min_days:
                problems[f"cert:{host}"] = f"certificate for {host} expires in {days:.1f} days"
        except Exception as e:  # noqa: BLE001
            problems[f"cert:{host}"] = f"certificate check for {host} failed: {e}"

    usage = shutil.disk_usage("/")
    pct = 100 * usage.used / usage.total
    if pct > float(os.environ.get("MONITOR_DISK_MAX_PCT", "85")):
        problems["disk:/"] = f"root filesystem {pct:.0f}% full"

    failed = subprocess.run(
        ["systemctl", "--failed", "--plain", "--no-legend", "--no-pager"],
        capture_output=True, text=True, check=False,
    ).stdout.splitlines()
    for unit in (line.split()[0] for line in failed if line.strip()):
        problems[f"unit:{unit}"] = f"systemd unit {unit} has failed"

    if Path("/run/reboot-required").exists():
        problems["reboot"] = "a reboot is pending (new kernel or libraries installed)"
    return problems


def send_mail(subject, body):
    msg = EmailMessage()
    msg["From"] = os.environ["MAIL_FROM"]
    msg["To"] = os.environ["MAIL_TO"]
    msg["Subject"] = subject
    msg.set_content(body)
    with smtplib.SMTP(os.environ["SMTP_HOST"], int(os.environ.get("SMTP_PORT", "587")), timeout=30) as s:
        s.starttls(context=ssl.create_default_context())
        s.login(os.environ["SMTP_USER"], os.environ["SMTP_PASSWORD"])
        s.send_message(msg)


def ping(failing):
    url = os.environ.get("HC_URL", "")
    if not url.startswith("https://"):
        return
    try:
        req = urllib.request.Request(url + ("/fail" if failing else ""), data=b"", method="POST")
        urllib.request.urlopen(req, timeout=10).read()
    except Exception:  # noqa: BLE001 - a ping failure must never fail the monitor
        pass


def main():
    now = collect()
    try:
        before = json.loads(STATE.read_text())
    except (FileNotFoundError, ValueError):
        before = {}

    new = {k: v for k, v in now.items() if k not in before}
    gone = {k: v for k, v in before.items() if k not in now}
    if new or gone:
        lines = []
        if new:
            lines += ["New problems:"] + [f"  - {v}" for v in new.values()] + [""]
        if gone:
            lines += ["Recovered:"] + [f"  - {v}" for v in gone.values()] + [""]
        if now:
            lines += ["Still open:"] + [f"  - {v}" for v in now.values()]
        else:
            lines += ["Nothing open."]
        subject = f"[{HOST}] " + (f"{len(new)} new problem(s)" if new else "all clear")
        try:
            send_mail(subject, "\n".join(lines) + "\n")
        except Exception as e:  # noqa: BLE001
            # Keep the old state so the change is mailed again next run.
            print(f"mail failed: {e}", file=sys.stderr)
            ping(True)
            return 1

    STATE.write_text(json.dumps(now))
    ping(bool(now))
    for v in now.values():
        print(v)
    return 0


if __name__ == "__main__":
    sys.exit(main())
