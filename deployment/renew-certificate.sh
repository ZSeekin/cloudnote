#!/bin/bash
set -euo pipefail
result=0
for certificate in topic-collab-ip cloudnote-domain; do
  docker run --rm --network host \
    -v /var/lib/topic-collab-acme:/acme \
    topic-collab-certbot:5.10.0 renew \
    --non-interactive --no-random-sleep-on-renew --cert-name "$certificate" \
    --config-dir /acme/config --work-dir /acme/work --logs-dir /acme/logs \
    --deploy-hook 'touch /acme/cloudnote-reload-required' || result=$?
done
if test -f /var/lib/topic-collab-acme/cloudnote-reload-required; then
  nginx -t
  systemctl reload nginx
  rm /var/lib/topic-collab-acme/cloudnote-reload-required
fi
exit "$result"
