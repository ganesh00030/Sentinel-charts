FROM node:20-alpine AS builder
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:20-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/server ./server
COPY --from=builder /app/shared ./shared
COPY --from=builder /app/package.json ./package.json
COPY server.ts tsconfig.json firebase-applet-config.json ./

# Hugging Face Spaces runs containers as UID 1000 (node) and routes traffic to port 7860 by default.
# Render/Koyeb automatically override PORT via environment variable at runtime.
RUN mkdir -p /app/data /data && chown -R node:node /app /data && chmod -R 775 /app/data /data

ENV NODE_ENV=production
ENV PORT=7860
ENV SQLITE_DB_PATH=/app/data/perpview.sqlite
EXPOSE 7860 3000

USER node
CMD ["npm", "start"]

