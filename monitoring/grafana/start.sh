#!/bin/sh
set -eu
export GF_SERVER_ROOT_URL="${RENDER_EXTERNAL_URL:?Render must provide the public Grafana URL}"
exec /run.sh
