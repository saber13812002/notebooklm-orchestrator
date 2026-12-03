# NLO — Stage B (NLO prefix on a shared domain): HTTPS reverse proxy
#
# TEMPLATE — render before install (see deploy/nginx/README.md).
#
# When to use this template (vs nlo-vhost.stageB.conf.tpl):
#   - nlo-vhost.stageB.conf.tpl fronts NLO on a DEDICATED domain and serves it
#     at `/` (a single `location / { proxy_pass … }`).
#   - This template fronts NLO under a `/nlo` PREFIX on a SHARED domain that
#     also serves other apps at `/` (e.g. ai.ismc.ir, which serves the RAG
#     Next.js app at `/`). This is the production configuration that has been
#     live since 2026-12-02 — see
#     docs/reports/NLO_ADMIN_PANEL_DIAGNOSIS_2026-12-03.md (§2.2) for the
#     verbatim, working vhost blocks.
#
# Why a separate template (deliberate):
#   The production NLO admin panel is a Vite SPA built with base `/nlo/`
#   (apps/web/vite.config.ts). It emits `/nlo/assets/*` URLs and the React
#   Router basename is `/nlo` (apps/web/src/lib/base-path.ts). The SPA's
#   relative `/api/...` fetches therefore resolve to `/nlo/api/...` in the
#   browser. To bridge that to the loopback NLO server (which serves the dist
#   at its OWN root — `/api/...` and `/assets/...`), nginx must REWRITE the
#   `/nlo` prefix off the path before proxying. The working rewrites are:
#
#       location ^~ /nlo/       -> proxy_pass http://__NLO_UPSTREAM__
#                                  (SPA + not-found fallback, prefix kept:
#                                   the NLO 404 handler returns index.html for
#                                   any non-/api GET, so the SPA fallback works
#                                   whether or not the prefix is stripped)
#       location = /nlo         -> proxy_pass http://__NLO_UPSTREAM__/nlo
#                                  (exact no-slash hit; mirrors the prefix path)
#       location ^~ /nlo/api/   -> rewrite ^/nlo/api/(.*)$   /api/$1   -> proxy
#                                  (API bridge — the critical piece: without it
#                                   the SPA fallback returns index.html (text/html)
#                                   for every /nlo/api/* request and the panel's
#                                   data calls all fail)
#       location ^~ /nlo/assets/-> rewrite ^/nlo/assets/(.*)$ /assets/$1 -> proxy
#                                  (asset bridge — THE critical piece: without it
#                                   the SPA fallback returns index.html (text/html)
#                                   for every JS/CSS request and the panel renders
#                                   BLANK. This was the 2026-12-02 incident.)
#
#   On a dedicated domain (stageB.conf.tpl) NLO is already served at `/`, so the
#   Vite build uses base `/` in that deployment and these rewrites do not apply —
#   do NOT copy them into stageB.conf.tpl.
#
# Placeholders (same __NLO_*__ literal-substitution convention as the other
# templates; the deploy script's stage() substitutes these literally and is
# fail-closed on any leftover):
#   __NLO_DOMAIN__          public domain hosting the shared vhost (e.g. ai.ismc.ir)
#   __NLO_LOG_DIR__         webserver log directory for this vhost
#   __NLO_ACME_WEBROOT__    certbot --webroot path
#   __NLO_CERT_DIR__        issued certificate dir (certbot: /etc/letsencrypt/live/<domain>)
#   __NLO_UPSTREAM__        NLO loopback upstream (default: 127.0.0.1:4870)
#   __NLO_MAX_UPLOAD_MB__   headroom above NLO_MAX_UPLOAD_BYTES for multipart overhead
#
#   The `/nlo` prefix and the RAG catch-all upstream (localhost:3002) are
#   hard-coded literals (host-specific, matching the live vhost style) — they
#   are NOT templated.
#
# CAUTION (shared-domain install):
#   If the target vhost file ALREADY contains the RAG `location ^~ /` catch-all
#   (as the live ai.ismc.ir.conf does), DO NOT add it again from this template —
#   a duplicate `server_name`/`location` is a config conflict. The RAG catch-all
#   is documented below as a comment for reference only. For a fresh domain where
#   this template is the sole vhost, uncomment the RAG block (adjust the upstream)
#   so `/` is not left unrouted.
#
# Independent file; must not touch any existing vhost. NLO stays loopback-only;
# no bind/firewall change. App auth is untouched.

# HTTP: ACME challenge + HTTPS redirect
server {
    listen 80;
    listen [::]:80;
    server_name __NLO_DOMAIN__;

    access_log __NLO_LOG_DIR__/__NLO_DOMAIN__.log;
    error_log  __NLO_LOG_DIR__/__NLO_DOMAIN__.error.log;

    # Let's Encrypt HTTP-01 challenge
    location ^~ /.well-known/acme-challenge/ {
        root __NLO_ACME_WEBROOT__;
    }

    location / {
        return 301 https://$host$request_uri;
    }
}

# HTTPS: NLO under the /nlo prefix (shared domain)
server {
    listen 443 ssl;
    listen [::]:443 ssl;
    http2 on;
    server_name __NLO_DOMAIN__;

    ssl_certificate     __NLO_CERT_DIR__/fullchain.pem;
    ssl_certificate_key __NLO_CERT_DIR__/privkey.pem;
    ssl_protocols       TLSv1.2 TLSv1.3;

    access_log __NLO_LOG_DIR__/__NLO_DOMAIN__.log;
    error_log  __NLO_LOG_DIR__/__NLO_DOMAIN__.error.log;

    # NLO_MAX_UPLOAD_BYTES = 200 MB (default) -> +10 MB headroom for multipart overhead
    client_max_body_size __NLO_MAX_UPLOAD_MB__m;

    # Long API operations (audio->text jobs can take minutes)
    proxy_connect_timeout 30s;
    proxy_read_timeout    600s;
    proxy_send_timeout    600s;
    proxy_http_version    1.1;

    # --- NLO SPA + not-found fallback (prefix kept; the NLO 404 handler serves
    # --- index.html for any non-/api GET, so client deep routes resolve) ---
    location ^~ /nlo/ {
        proxy_pass http://__NLO_UPSTREAM__;
        proxy_set_header Host              $host;
        proxy_set_header X-Real-IP         $remote_addr;
        proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_buffering off;
    }

    # Exact no-slash hit (/nlo) — mirrors the prefix path.
    location = /nlo {
        proxy_pass http://__NLO_UPSTREAM__/nlo;
        proxy_set_header Host              $host;
        proxy_set_header X-Real-IP         $remote_addr;
        proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_buffering off;
    }

    # --- NLO API bridge: /nlo/api/* -> /api/* ---
    location ^~ /nlo/api/ {
        rewrite ^/nlo/api/(.*)$ /api/$1;
        proxy_pass http://__NLO_UPSTREAM__;
        proxy_set_header Host              $host;
        proxy_set_header X-Real-IP         $remote_addr;
        proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_buffering off;
    }

    # --- NLO asset bridge: /nlo/assets/* -> /assets/* (critical: without this
    # --- the SPA fallback returns text/html and the panel renders blank) ---
    location ^~ /nlo/assets/ {
        rewrite ^/nlo/assets/(.*)$ /assets/$1;
        proxy_pass http://__NLO_UPSTREAM__;
        proxy_set_header Host              $host;
        proxy_set_header X-Real-IP         $remote_addr;
        proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_buffering off;
    }

    # Clean upstream-error handling (502/504 -> readable 503 body)
    error_page 502 503 504 /nlo-maintenance;
    location = /nlo-maintenance {
        internal;
        default_type text/plain;
        return 503 "NLO upstream is temporarily unavailable (502/504). Please retry in a moment.\n";
    }

    # Security headers
    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
    add_header X-Content-Type-Options nosniff always;
    add_header X-Frame-Options DENY always;
    add_header Referrer-Policy strict-origin-when-cross-origin always;

    # --- RAG catch-all (REFERENCE ONLY — do NOT uncomment if the live vhost
    # --- already routes / to the RAG Next.js app; duplicate location is a
    # --- conflict). On the shared ai.ismc.ir vhost this is:
    #
    #     location ^~ / {
    #         proxy_pass http://localhost:3002;
    #         proxy_set_header Host              $host;
    #         proxy_set_header X-Real-IP         $remote_addr;
    #         proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
    #         proxy_set_header X-Forwarded-Proto $scheme;
    #     }
    #
    # For a fresh domain where this template is the sole vhost, uncomment the
    # block above (adjust the upstream to the RAG app) so `/` is not unrouted.
}
