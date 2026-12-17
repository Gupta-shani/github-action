FROM dhi.io/node:22-alpine3.23-dev as builder

WORKDIR /src

COPY package*.json ./

RUN --mount=type=cache,target=/root/.npm npm ci && npm run build 

FROM dhi.io/node:22-alpine3.23

WORKDIR /src

COPY --from=builder --chown=node:node /src/dist ./dist

COPY --from=builder --chown=node:node /src/node_modules ./node_modules

CMD ["node","dist/app.js"]
