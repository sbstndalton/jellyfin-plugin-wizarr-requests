FROM node:22-alpine
ARG VERSION=dev
LABEL org.opencontainers.image.source="https://github.com/sbstndalton/jellyfin-plugin-wizarr-requests" \
      org.opencontainers.image.title="media-release-guard" \
      org.opencontainers.image.version="${VERSION}"
WORKDIR /app
COPY guard.cjs .
# Mount the private JSON configuration read-only at /config/private.json.
CMD ["node", "guard.cjs"]
