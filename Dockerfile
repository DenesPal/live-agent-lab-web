# Development image: runs the Vite dev server (`npm run dev`) with hot reload.
# The source is not copied in; Compose bind-mounts the project at /app. Only the
# dependencies are installed here, from package.json and package-lock.json.
# No API keys belong in this image: the app asks for them in the browser.
#
# Use it through Compose: `docker compose up` (see README, "Develop in Docker").

ARG NODE_VERSION=22
FROM node:${NODE_VERSION}-bookworm-slim

# Run as the unprivileged `node` user. On a Linux host the dev server writes
# `.svelte-kit/` into the bind-mounted checkout, so that user's UID/GID must
# match the host user's; Compose passes DEV_UID/DEV_GID (default 1000).
ARG UID=1000
ARG GID=1000
RUN groupmod -o -g "$GID" node && usermod -o -u "$UID" -g "$GID" node

# node_modules lives in a volume (see compose.yaml); create it owned by `node`
# so the volume inherits that ownership.
WORKDIR /app
RUN mkdir -p node_modules && chown -R node:node /app

COPY --chmod=755 docker/dev-entrypoint.sh /usr/local/bin/dev-entrypoint.sh
# Strip CRLF in case a Windows checkout converted the line endings.
RUN sed -i 's/\r$//' /usr/local/bin/dev-entrypoint.sh

USER node

COPY --chown=node:node package.json package-lock.json .npmrc ./
# `prepare` runs `svelte-kit sync`, which needs the source; it tolerates the
# failure here and the dev server runs the sync on start.
# The stamp matches what dev-entrypoint.sh computes, so the first start skips
# a second install.
RUN npm ci --no-audit --no-fund \
	&& echo "$(sha256sum package-lock.json | cut -d' ' -f1) $(node -v) $(uname -m)" \
		> node_modules/.install-stamp

EXPOSE 5173

ENTRYPOINT ["dev-entrypoint.sh"]
# --host 0.0.0.0: listen on all interfaces inside the container, so the
# published port reaches the server. --strictPort: fail rather than silently
# move to another port that is not published.
CMD ["npm", "run", "dev", "--", "--host", "0.0.0.0", "--port", "5173", "--strictPort"]
