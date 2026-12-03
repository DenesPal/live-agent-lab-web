# Development image: runs the Vite dev server (`npm run dev`). The source is not
# copied in; Compose bind-mounts the project at /app, and the server picks up
# edits on the next browser reload (no HMR push, see docker/dev-server.sh). Only
# the dependencies are installed here, from package.json and package-lock.json.
# No API keys belong in this image: the app asks for them in the browser.
#
# Use it through Compose: `docker compose up` (see README, "Develop in Docker").

ARG NODE_VERSION=22
FROM node:${NODE_VERSION}-bookworm-slim

# Run as the unprivileged `node` user. On a Linux host the dev server writes
# `.svelte-kit/` into the bind-mounted checkout, so that user's UID/GID must
# match the host user's; Compose passes UID/GID (default 1000).
ARG UID=1000
ARG GID=1000
RUN groupmod -o -g "$GID" node && usermod -o -u "$UID" -g "$GID" node

# node_modules lives in a volume (see compose.yaml); create it owned by `node`
# so the volume inherits that ownership.
WORKDIR /app
RUN mkdir -p node_modules && chown -R node:node /app

# Strip CRLF in case a Windows checkout converted the line endings.
COPY --chmod=755 docker/dev-install.sh /usr/local/bin/
RUN sed -i 's/\r$//' /usr/local/bin/dev-install.sh

USER node

COPY --chown=node:node package.json package-lock.json .npmrc ./
# dev-install.sh runs `npm ci` and writes the stamp the entrypoint checks, so
# the first start skips a second install.
RUN dev-install.sh

# After the install, so editing these scripts doesn't redo it.
USER root
COPY --chmod=755 docker/dev-entrypoint.sh docker/dev-server.sh /usr/local/bin/
RUN sed -i 's/\r$//' /usr/local/bin/dev-entrypoint.sh /usr/local/bin/dev-server.sh
USER node

EXPOSE 5173

ENTRYPOINT ["dev-entrypoint.sh"]
# dev-server.sh runs `npm run dev -- <these arguments>` and restarts it after
# the dependency files change.
# --host 0.0.0.0: listen on all interfaces inside the container, so the
# published port reaches the server. --strictPort: fail rather than silently
# move to another port that is not published.
CMD ["dev-server.sh", "--host", "0.0.0.0", "--port", "5173", "--strictPort"]
