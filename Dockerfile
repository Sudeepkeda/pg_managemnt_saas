# ---------- Stage 1: install packages and build API + web ----------
FROM node:22-slim AS build
WORKDIR /app
COPY . .
# Install only what API, web and shared need (skips the heavy Expo/mobile packages)
RUN npm ci --workspace=@pg/shared --workspace=@pg/api --workspace=@pg/web --include-workspace-root
RUN npm run build:api && npm run build:web

# ---------- Stage 2: API container ----------
FROM build AS api
ENV DATA_DIR=/var/lib/pgmanager
EXPOSE 4000
CMD ["node", "apps/api/dist/server.js"]

# ---------- Stage 3: Web container (Nginx serves the React build) ----------
FROM nginx:1.27-alpine AS web
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/apps/web/dist /usr/share/nginx/html