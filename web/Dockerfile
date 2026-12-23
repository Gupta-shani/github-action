# Start from an image that already has Node.js 24
FROM dhi.io/node:24-debian13-dev

WORKDIR /app

COPY package.json package-lock.json ./

RUN npm ci

COPY . .

EXPOSE 4200

CMD [ "npm","start","--","--host","0.0.0.0" ]