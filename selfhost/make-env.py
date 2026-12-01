#!/usr/bin/env python3
"""Writes the .env for one copy of the stack: sudo python3 make-env.py <live|dev> > .env

A fresh database password and JWT secret, anon and service_role keys signed with it (HS256,
10 years), and the Gmail app password read from /etc/msmtprc (hence sudo)."""
import base64
import hashlib
import hmac
import json
import re
import secrets
import sys
import time

env = sys.argv[1]
host = {"live": "pool", "dev": "pooldev"}[env]
jwt_secret = secrets.token_urlsafe(48)


def b64(b):
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def key(role):
    now = int(time.time())
    head = b64(json.dumps({"alg": "HS256", "typ": "JWT"}).encode())
    body = b64(json.dumps({"role": role, "iss": "supabase", "iat": now, "exp": now + 10 * 365 * 86400}).encode())
    sig = b64(hmac.new(jwt_secret.encode(), f"{head}.{body}".encode(), hashlib.sha256).digest())
    return f"{head}.{body}.{sig}"


smtp_pass = re.search(r"^\s*password\s+(.+)$", open("/etc/msmtprc").read(), re.M).group(1).strip()
sender = "Pool Tracker (dev)" if env == "dev" else "Pool Tracker"
print(f"""GATEWAY_NAME={host}-api
API_EXTERNAL_URL=https://{host}-api.simsey.co.nz
SITE_URL=https://{host}.simsey.co.nz
JWT_EXPIRY=3600
POSTGRES_PASSWORD={secrets.token_hex(24)}
JWT_SECRET={jwt_secret}
ANON_KEY={key("anon")}
SERVICE_ROLE_KEY={key("service_role")}
SMTP_USER=sentinelmako@gmail.com
SMTP_PASS="{smtp_pass}"
SMTP_SENDER_NAME="{sender}\"""")
