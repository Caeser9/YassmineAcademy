# Two images from one file: `--target api` and `--target web`.
FROM node:24-slim AS base
RUN npm install --global pnpm@12.14.0
ENV NEXT_TELEMETRY_DISABLED=1
WORKDIR /repo

# Dependencies first: this layer is reused as long as the lock file does not change.
FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
RUN pnpm install --frozen-lockfile
COPY . .

FROM deps AS build-api
RUN pnpm --filter @yassmine/api build && cp -r apps/api/src/db/migrations apps/api/dist/db/migrations
RUN pnpm --filter @yassmine/api deploy --prod --legacy /out
# The shared contract is TypeScript in the repository: compiled here, since Node does not read
# TypeScript inside node_modules.
RUN cd packages/shared && pnpm exec tsc --noEmit false --module commonjs --moduleResolution node --declaration false --outDir /tmp/shared \
  && target="$(realpath /out/node_modules/@yassmine/shared)" && rm -rf "$target/src" && cp /tmp/shared/index.js "$target/index.js" \
  && echo '{"name":"@yassmine/shared","version":"0.1.0","main":"index.js"}' > "$target/package.json" \
  && rm -rf /out/src /out/scripts /out/tsconfig*.json

FROM node:24-slim AS api
ENV NODE_ENV=production PORT=4100 AVATAR_UPLOAD_DIR=/data/uploads COURSE_FILES_DIR=/data/course-files PAYMENT_PROOFS_DIR=/data/payment-proofs
WORKDIR /app
COPY --from=build-api /out ./
RUN mkdir -p /data/uploads /data/course-files /data/payment-proofs && chown -R node:node /data
USER node
EXPOSE 4100
CMD ["node", "dist/main.js"]

FROM deps AS build-web
# Read at build time and written into the pages: the browser calls /api on the same domain.
ENV NEXT_PUBLIC_API_URL=/api NEXT_OUTPUT=standalone
RUN pnpm --filter @yassmine/web build

FROM node:24-slim AS web
ENV NODE_ENV=production PORT=3000 HOSTNAME=0.0.0.0 NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
COPY --from=build-web --chown=node:node /repo/apps/web/.next/standalone ./
COPY --from=build-web --chown=node:node /repo/apps/web/.next/static ./apps/web/.next/static
COPY --from=build-web --chown=node:node /repo/apps/web/public ./apps/web/public
USER node
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
