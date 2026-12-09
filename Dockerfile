FROM node:22-slim AS builder
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*
COPY package*.json ./
RUN npm ci --include=dev || npm install --include=dev
COPY . .
RUN npm run build

FROM node:22-slim AS prod-deps
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*
COPY package*.json ./
RUN npm ci --omit=dev || npm install --omit=dev

FROM node:22-slim
WORKDIR /app
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/server ./server
COPY --from=builder /app/shared ./shared
COPY --from=builder /app/src ./src
COPY --from=builder /app/package.json ./package.json
COPY server.ts tsconfig.json ./

# Hugging Face Spaces runs containers as UID 1000 (node) and routes traffic to port 7860 by default.
# Render/Koyeb automatically override PORT via environment variable at runtime.
RUN mkdir -p /app/data /data /var/data && chown -R node:node /app /data /var/data && chmod -R 775 /app/data /data /var/data

ENV NODE_ENV=production
ENV PORT=7860
ENV SQLITE_DB_PATH=/app/data/perpview.sqlite
EXPOSE 7860 3000

USER node
CMD ["npm", "start"]
