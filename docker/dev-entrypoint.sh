#!/bin/sh
# Keeps the node_modules volume in step with package-lock.json. The volume is
# filled from the image the first time and then outlives rebuilds, so after a
# dependency change it would otherwise hold stale packages.
set -eu

# A volume (or .svelte-kit/) left by an earlier run with another UID can't be
# written by this user; say how to reset instead of failing deep inside Vite.
if [ "$(stat -c %u node_modules)" != "$(id -u)" ] ||
	{ [ -e .svelte-kit ] && [ ! -w .svelte-kit ]; }; then
	echo "dev-entrypoint: node_modules or .svelte-kit belongs to another user" >&2
	echo "(the container UID changed). Reset them, then start again:" >&2
	echo "  docker compose down -v && sudo rm -rf .svelte-kit" >&2
	exit 1
fi

stamp=node_modules/.install-stamp
# Also key on Node version and CPU architecture: native packages differ.
want="$(sha256sum package-lock.json | cut -d' ' -f1) $(node -v) $(uname -m)"

# `docker compose run` next to `up` shares the volume; install one at a time.
exec 9>node_modules/.install-lock
flock 9
if [ ! -f "$stamp" ] || [ "$(cat "$stamp")" != "$want" ]; then
	echo "dev-entrypoint: dependencies changed, running npm ci"
	npm ci --no-audit --no-fund
	echo "$want" >"$stamp"
fi
flock -u 9

exec "$@"
