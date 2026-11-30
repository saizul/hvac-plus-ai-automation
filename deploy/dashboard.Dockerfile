FROM node:22-alpine AS build
WORKDIR /app
COPY . .
RUN npm ci && npm run build -w @hvac-plus/engine && npm run build -w @hvac-plus/dashboard

FROM nginx:1.27-alpine
COPY --from=build /app/apps/dashboard/out /usr/share/nginx/html
EXPOSE 80
