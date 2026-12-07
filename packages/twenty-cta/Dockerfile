# CTA ingress, worker and migrator. Built from packages/twenty-cta only; runs TypeScript with tsx.
FROM node:26.13.1-bookworm-slim

# Corepack otherwise waits for a download confirmation and the build fails without a TTY.
ENV NODE_ENV=production
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
WORKDIR /app
# Node 25+ no longer bundles corepack.
RUN npm install --global corepack@0.34.6 && corepack enable

COPY package.json yarn.lock .yarnrc.yml ./
RUN yarn install --immutable

COPY tsconfig.json ./
COPY src ./src

USER node
EXPOSE 3010
CMD ["yarn", "ingress:start"]
