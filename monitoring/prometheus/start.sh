#!/bin/sh
set -eu
umask 077
: "${METRICS_TOKEN:?Set METRICS_TOKEN to the backend scrape credential}"
if [ "${#METRICS_TOKEN}" -lt 32 ]; then
  echo 'METRICS_TOKEN must contain at least 32 bytes' >&2
  exit 1
fi
mkdir -p /tmp/marketmitra-secrets
printf '%s' "$METRICS_TOKEN" > /tmp/marketmitra-secrets/metrics_token
sed -e 's|/run/secrets/metrics_token|/tmp/marketmitra-secrets/metrics_token|g' \
    -e "s|blackbox:9115|${BLACKBOX_ADDRESS:-blackbox:9115}|g" \
    /etc/prometheus/prometheus.yml > /tmp/marketmitra-prometheus.yml
unset METRICS_TOKEN
/bin/promtool check config /tmp/marketmitra-prometheus.yml
exec /bin/prometheus --config.file=/tmp/marketmitra-prometheus.yml \
  --storage.tsdb.path=/prometheus --storage.tsdb.retention.time=15d \
  --storage.tsdb.retention.size=1GB --web.listen-address=0.0.0.0:9090
