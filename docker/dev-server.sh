#!/bin/sh
# Runs the Vite dev server and keeps it in step with the checkout, so the
# container can stay up across `git pull`s:
#
# - Source changes need nothing here. Vite serves modules on demand from the
#   bind mount, and HMR is off (DEV_HMR=false, see vite.config.ts), so an open
#   page isn't reloaded or cut off; the next manual reload gets the new code.
# - When package.json or package-lock.json changes, stop the server, run
#   `npm ci` and start it again. The server restarts without pushing anything
#   to open pages; reload the browser once it is back.
#
# Arguments go to `npm run dev --` (host, port, ...).
set -u

POLL_SECONDS=3

fingerprint() {
	cat package.json package-lock.json | sha256sum | cut -d' ' -f1
}

# The server runs in its own session (setsid), so it can be stopped together with
# the processes npm starts for it: killing only `npm` leaves Vite holding the port.
server_pid=
stop_server() {
	if [ -n "$server_pid" ]; then
		kill -s TERM -- "-$server_pid" 2>/dev/null || true
		wait "$server_pid" 2>/dev/null || true
		server_pid=
	fi
}

# `sleep` in the background, so a signal interrupts it at once.
nap() {
	sleep "$1" &
	wait $! || true
}

# Wait until the files stop changing: a `git pull` writes them one by one.
settle() {
	prev=$(fingerprint)
	while :; do
		nap 2
		cur=$(fingerprint)
		[ "$cur" = "$prev" ] && return 0
		prev=$cur
	done
}

trap 'stop_server; exit 0' INT TERM

while :; do
	started=$(fingerprint)
	# In the background, so a signal during the install is handled at once.
	dev-install.sh &
	if ! wait $!; then
		echo "dev-server: npm ci failed (package.json and package-lock.json out of sync?)." >&2
		echo "dev-server: waiting for the next change to either file." >&2
		while [ "$(fingerprint)" = "$started" ]; do nap "$POLL_SECONDS"; done
		settle
		continue
	fi

	setsid npm run dev -- "$@" &
	server_pid=$!

	changed=0
	while kill -0 "$server_pid" 2>/dev/null; do
		nap "$POLL_SECONDS"
		if [ "$(fingerprint)" != "$started" ]; then
			changed=1
			break
		fi
	done

	if [ "$changed" = 0 ]; then
		# The server stopped by itself (port taken, crash): same exit code.
		wait "$server_pid"
		exit $?
	fi

	settle
	echo "dev-server: package.json or package-lock.json changed; reinstalling and restarting."
	echo "dev-server: reload the browser once the server is back."
	stop_server
done
