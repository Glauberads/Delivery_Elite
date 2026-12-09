FROM node:22-slim

RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json ./
RUN npm install --omit=dev && npm install --no-save typescript @types/node @types/better-sqlite3

COPY tsconfig.json ./
COPY src ./src

RUN npx tsc && mkdir -p /app/data

EXPOSE 3005

CMD ["node", "dist/index.js"]
