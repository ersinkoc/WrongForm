# syntax=docker/dockerfile:1
FROM node:26.13.1-bookworm-slim AS build
WORKDIR /workspace
RUN npm install --global pnpm@12.23.0
COPY . .
RUN pnpm --filter @wrongform/pdf-renderer install --frozen-lockfile
RUN pnpm --filter @wrongform/pdf-renderer build
RUN pnpm --filter @wrongform/pdf-renderer --prod deploy /output

FROM node:26.13.1-bookworm-slim AS runtime
WORKDIR /opt/wrongform-renderer
ENV NODE_ENV=production \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright \
    WRONGFORM_RENDERER_HOST=0.0.0.0 \
    XDG_CACHE_HOME=/tmp/.cache \
    XDG_CONFIG_HOME=/tmp/.config
COPY --from=build /output/ ./
COPY --from=build /workspace/apps/renderer/dist ./dist
RUN ./node_modules/.bin/playwright-core install --with-deps --only-shell chromium \
    && apt-get update \
    && apt-get install -y --no-install-recommends poppler-utils fonts-noto-core fonts-noto-mono \
    && rm -rf /var/lib/apt/lists/*
USER node
EXPOSE 3000
CMD ["node", "dist/main.js"]
