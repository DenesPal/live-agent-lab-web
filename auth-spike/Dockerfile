# Sandbox for the auth spike: Python 3 + the Codex CLI, nothing from your host.
#
#   docker build -t gpt-live-auth-spike auth-spike
#   docker run --rm -it -p 127.0.0.1:1455:1455 \
#     -v "$PWD/auth-spike:/work/auth-spike" -v gpt-live-auth-spike-codex:/root/.codex \
#     gpt-live-auth-spike
#
# See "Running in Docker" in README.md.

# Node only supplies the runtime the Codex CLI needs; both images are Debian bookworm.
FROM node:22-bookworm-slim AS node

FROM python:3.12-slim-bookworm

ARG CODEX_VERSION=0.171.0
ARG WITH_AIORTC=0

COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /usr/local/lib/node_modules /usr/local/lib/node_modules
RUN ln -s /usr/local/lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
 && ln -s /usr/local/lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx

# websockets for 07; certifi and aiortc are optional helpers.
RUN pip install --no-cache-dir certifi websockets==15.0.1 \
 && if [ "$WITH_AIORTC" = "1" ]; then pip install --no-cache-dir aiortc; fi

# Codex CLI for 02_codex_cli_login.py. There is no OS keyring in the container,
# so Codex is told to keep its login in /root/.codex/auth.json (a Docker volume).
RUN npm install -g "@openai/codex@${CODEX_VERSION}" && npm cache clean --force
RUN mkdir -p /root/.codex-defaults \
 && printf 'cli_auth_credentials_store = "file"\n' > /root/.codex-defaults/config.toml

# The OAuth callback server must listen on all interfaces for -p 1455:1455 to reach it.
ENV SPIKE_BIND_HOST=0.0.0.0 \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

WORKDIR /work/auth-spike
# Seed the Codex config into the volume on first start, then open a shell.
CMD ["bash", "-c", "mkdir -p /root/.codex && { [ -f /root/.codex/config.toml ] || cp /root/.codex-defaults/config.toml /root/.codex/; }; echo 'Auth spike shell. Start with: python3 01_api_key.py   (README.md, section Running in Docker)'; exec bash"]
