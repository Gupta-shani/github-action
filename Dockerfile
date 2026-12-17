FROM dhi.io/node:22-alpine3.23-dev AS builder

WORKDIR /src

COPY package*.json ./

RUN --mount=type=cache,target=/root/.npm npm ci --omit=dev

COPY app.js ./

FROM dhi.io/node:22-alpine3.23

WORKDIR /src

COPY --from=builder --chown=node:node /src/app.js ./app.js

COPY --from=builder --chown=node:node /src/node_modules ./node_modules

COPY --from=builder --chown=node:node /src/package.json ./package.json

CMD ["node","app.js"]
