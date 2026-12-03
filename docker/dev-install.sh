#!/bin/sh
# Brings node_modules in step with package.json and package-lock.json: runs
# `npm ci` unless the install stamp already matches. Used by the image build,
# by dev-entrypoint.sh and by dev-server.sh. The node_modules volume is filled
# from the image the first time and then outlives rebuilds, so after a
# dependency change it would otherwise hold stale packages.
set -eu

stamp=node_modules/.install-stamp
# Also key on the Node version and CPU architecture: native packages differ.
want="$(cat package.json package-lock.json | sha256sum | cut -d' ' -f1) $(node -v) $(uname -m)"

# `docker compose run` next to `up` shares the volume; install one at a time.
# The lock lives next to the stamp, so it's gone with a failed install's wipe.
mkdir -p node_modules
exec 9>node_modules/.install-lock
flock 9
if [ ! -f "$stamp" ] || [ "$(cat "$stamp")" != "$want" ]; then
	echo "dev-install: dependencies changed, running npm ci"
	# `prepare` runs `svelte-kit sync`, which needs the source (absent during
	# the image build); it tolerates that and the dev server syncs on start.
	npm ci --no-audit --no-fund
	echo "$want" >"$stamp"
fi
