#!/bin/sh
# Checks the container user can work in the checkout, brings node_modules up to
# date, then runs the command (the dev server through dev-server.sh by default,
# or for example `npm test` with `docker compose run --rm dev npm test`).
set -eu

# A volume (or .svelte-kit/) left by an earlier run with another UID can't be
# written by this user; say how to reset instead of failing deep inside Vite.
if [ "$(stat -c %u node_modules)" != "$(id -u)" ] ||
	{ [ -e .svelte-kit ] && [ ! -w .svelte-kit ]; }; then
	echo "dev-entrypoint: node_modules or .svelte-kit belongs to another user" >&2
	echo "(the container UID changed, or UID/GID weren't passed: bash doesn't" >&2
	echo "export UID). Reset them, then start with your IDs:" >&2
	echo "  docker compose down -v && sudo rm -rf .svelte-kit" >&2
	echo "  env UID=\$(id -u) GID=\$(id -g) docker compose up --build" >&2
	exit 1
fi

# The dev server writes .svelte-kit/ into the checkout. Compose builds the
# image with UID/GID, which default to 1000 when the shell doesn't export them.
if [ ! -w . ]; then
	echo "dev-entrypoint: the checkout isn't writable by UID $(id -u)/GID $(id -g)." >&2
	echo "Start with your own IDs (bash doesn't export UID, and has no GID):" >&2
	echo "  env UID=\$(id -u) GID=\$(id -g) docker compose up --build" >&2
	echo "See README, \"Develop in Docker\"." >&2
	exit 1
fi

# The dev server script installs by itself, and keeps running when the install
# fails (out-of-sync files), so leave it to that.
[ "${1:-}" = dev-server.sh ] || dev-install.sh

exec "$@"
