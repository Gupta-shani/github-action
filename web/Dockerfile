# ---------- STAGE 1: build the web app ----------
FROM dhi.io/node:24-debian13-dev AS builder

WORKDIR /app

COPY package.json package-lock.json ./

RUN npm ci

COPY . .

RUN npm run build

# ---------- STAGE 2: serve it with nginx ----------
FROM nginx:alpine

# Where nginx listens, and where /api is passed to (host:port of the API)
ENV WEB_LISTEN=4200
ENV API_UPSTREAM=127.0.0.1:3000

# The nginx image fills in the two settings above when the container starts
COPY nginx.conf.template /etc/nginx/templates/default.conf.template
COPY --from=builder /app/dist/gis/browser /usr/share/nginx/html

EXPOSE 4200
