# ---------- STAGE 1: build the code ----------
FROM dhi.io/node:24-debian13-dev AS builder


WORKDIR /app

COPY package.json package-lock.json ./

RUN npm ci

COPY nest-cli.json tsconfig.json tsconfig.build.json ./

COPY src ./src

RUN npm run build

RUN npm prune --omit=dev

# ---------- STAGE 2: run the code ----------
FROM dhi.io/node:24-debian13-dev


WORKDIR /app

USER root

# GDAL reads and writes map files (KML, Shapefile...). The API needs it.
RUN apt-get update \
    && apt-get install -y --no-install-recommends gdal-bin \
    && rm -rf /var/lib/apt/lists/*


# Folder for uploaded files, owned by the normal user (id 1000)
RUN mkdir -p /app/uploads && chown 1000:1000 /app/uploads
# Folder for uploaded files, owned by the normal user (id 1000)
RUN mkdir -p /app/uploads && chown 1000:1000 /app/uploads

# Settings for the app
ENV NODE_ENV=production
ENV PORT=3000
ENV GDAL_RUNNER=local
ENV UPLOAD_TMP_DIR=/app/uploads

# Take only what we need from stage 1
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
COPY package.json ./
# Files that create the database tables (npm run db:setup)
COPY migrations ./migrations

# For safety, run the app as a normal user, not root
USER 1000:1000

# The app listens on this port
EXPOSE 3000


# Start the app
CMD ["node", "dist/main.js"]