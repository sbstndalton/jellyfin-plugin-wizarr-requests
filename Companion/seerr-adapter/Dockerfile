FROM node:22-alpine
ARG VERSION=dev
LABEL org.opencontainers.image.source="https://github.com/sbstndalton/jellyfin-plugin-wizarr-requests" \
      org.opencontainers.image.title="seerr-link-adapter" \
      org.opencontainers.image.version="${VERSION}"
WORKDIR /app
COPY adapter.cjs .
CMD ["node", "adapter.cjs"]
