FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm ci
COPY tsconfig.json next.config.ts ./
COPY src ./src
COPY public ./public
RUN npx next build

FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production DATA_DIR=/data SECRETS_DIR=/secrets
COPY --from=restic/restic:0.20.0 /usr/bin/restic /usr/local/bin/restic
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/.next ./.next
COPY public ./public
COPY next.config.ts tsconfig.json ./
COPY src ./src
COPY scripts ./scripts
COPY migrations ./migrations
# next start가 이미지 캐시를 쓰는 폴더와 이름 있는 볼륨의 소유자를 맞춘다.
RUN mkdir -p /data /secrets .next/cache && chown -R node:node /data /secrets .next/cache
USER node
EXPOSE 4400
CMD ["node_modules/.bin/next", "start", "-p", "4400"]
