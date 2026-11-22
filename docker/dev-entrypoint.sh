#!/bin/sh
# Keeps the node_modules volume in step with package-lock.json. The volume is
# filled from the image the first time and then outlives rebuilds, so after a
# dependency change it would otherwise hold stale packages.
set -eu

stamp=node_modules/.package-lock.sha256
want=$(sha256sum package-lock.json | cut -d' ' -f1)

if [ ! -f "$stamp" ] || [ "$(cat "$stamp")" != "$want" ]; then
	echo "dev-entrypoint: package-lock.json changed, running npm ci"
	npm ci --no-audit --no-fund
	echo "$want" > "$stamp"
fi

exec "$@"
