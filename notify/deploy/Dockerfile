# The notifications service, started as its README says. The build context is the repo root, as for
# every service here; it uses nothing of the standard, so it copies only notify/. It needs
# PUBLIC_URL, APP_URL and RESEND_API_KEY, and refuses to start without them. No VOLUME line: the
# platform mounts the volume for DATA_DIR itself.
# Node's official image from Google's Docker Hub mirror, as the other services': Docker Hub's pull
# limit failed our builds.
FROM mirror.gcr.io/library/node:24.23.0-bookworm-slim
WORKDIR /services
COPY notify/ notify/
RUN cd notify && npm ci --omit=dev --no-audit --no-fund
WORKDIR /services/notify
# Node itself, not npm, so the SIGTERM a deploy sends reaches it and it closes its file.
CMD ["node", "--disable-warning=ExperimentalWarning", "src/main.ts"]
