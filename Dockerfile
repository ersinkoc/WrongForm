# syntax=docker/dockerfile:1
FROM node:26.13.1-bookworm-slim AS build
WORKDIR /workspace
RUN npm install --global pnpm@12.23.0
COPY . .
RUN pnpm install --frozen-lockfile
RUN pnpm exec turbo run build --filter=@wrongform/deployment... --filter=@wrongform/admin --filter=@wrongform/runtime
RUN pnpm --filter=@wrongform/deployment --prod deploy /output

FROM node:26.13.1-bookworm-slim AS runtime
ARG WRONGFORM_IMAGE_REVISION=
LABEL org.opencontainers.image.revision=$WRONGFORM_IMAGE_REVISION \
      io.wrongform.component=application
ENV NODE_ENV=production \
    NODE_OPTIONS=--disable-sigusr1
WORKDIR /opt/wrongform
COPY --from=build /output/ ./
COPY --from=build /workspace/apps/admin/dist ./admin
COPY --from=build /workspace/apps/runtime/dist ./runtime
COPY LICENSE ./LICENSE
COPY --chmod=0755 deploy/entrypoint.sh /usr/local/bin/wrongform-entrypoint
RUN apt-get update \
    && apt-get install -y --no-install-recommends fonts-noto-core fonts-noto-mono \
    && rm -rf /var/lib/apt/lists/* \
    && chmod 0755 node_modules/@wrongform/cli/dist/cli.js \
    && ln -s /opt/wrongform/node_modules/@wrongform/cli/dist/cli.js /usr/local/bin/wrongform \
    && install -d -o node -g node -m 0700 /var/lib/wrongform /var/lib/wrongform-postgres /var/lib/wrongform-files
USER node
EXPOSE 3000
ENTRYPOINT ["wrongform-entrypoint"]
CMD ["serve", "--config-file", "/var/lib/wrongform/config.json", "--database-url-file", "/var/lib/wrongform/installation-url", "--directory", "/opt/wrongform", "--admin-directory", "/opt/wrongform/admin", "--runtime-directory", "/opt/wrongform/runtime", "--setup-key-file", "/var/lib/wrongform/setup-key", "--host", "0.0.0.0"]
