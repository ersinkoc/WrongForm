# syntax=docker/dockerfile:1
FROM node:26.13.1-bookworm-slim AS build
WORKDIR /workspace
RUN npm install --global pnpm@12.23.0
COPY . .
RUN pnpm --filter @wrongform/pdf-renderer install --frozen-lockfile
RUN pnpm --filter @wrongform/pdf-renderer build
RUN pnpm --filter @wrongform/pdf-renderer --prod deploy /output

FROM node:26.13.1-bookworm-slim AS runtime
ARG WRONGFORM_IMAGE_REVISION=
LABEL org.opencontainers.image.revision=$WRONGFORM_IMAGE_REVISION \
      io.wrongform.component=renderer
WORKDIR /opt/wrongform-renderer
ENV NODE_ENV=production \
    NODE_OPTIONS=--disable-sigusr1 \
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

FROM build AS visual-build
RUN pnpm --filter @wrongform/pdf-renderer exec tsup test/render-references.ts --format esm --out-dir /visual

FROM runtime AS visual
COPY --from=visual-build /visual/render-references.js ./dist/render-references.js
ENTRYPOINT ["node", "dist/render-references.js"]
CMD []

FROM runtime AS production
