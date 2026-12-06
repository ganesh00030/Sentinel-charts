FROM node:24-slim AS builder
WORKDIR /app
COPY package*.json ./
RUN npm ci --include=dev || npm install --include=dev
COPY . .
RUN npm run build

FROM node:24-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev || npm install --omit=dev
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/server ./server
COPY --from=builder /app/shared ./shared
COPY --from=builder /app/package.json ./package.json
COPY server.ts tsconfig.json ./

# Hugging Face Spaces runs containers as UID 1000 (node) and routes traffic to port 7860 by default.
# Render/Koyeb automatically override PORT via environment variable at runtime.
RUN mkdir -p /app/data /data && chown -R node:node /app /data && chmod -R 775 /app/data /data

ENV NODE_ENV=production
ENV PORT=7860
ENV SQLITE_DB_PATH=/app/data/perpview.sqlite
EXPOSE 7860 3000

USER node
CMD ["npm", "start"]
