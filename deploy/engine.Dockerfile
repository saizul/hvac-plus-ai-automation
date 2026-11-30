FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/engine/package.json packages/engine/
COPY apps/dashboard/package.json apps/dashboard/
RUN npm ci --workspace @hvac-plus/engine --include-workspace-root=false
COPY packages/engine packages/engine
RUN npm run build -w @hvac-plus/engine

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/packages/engine/dist ./dist
COPY packages/engine/package.json ./
USER node
EXPOSE 8080
HEALTHCHECK CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1
CMD ["node", "dist/serve.js"]
