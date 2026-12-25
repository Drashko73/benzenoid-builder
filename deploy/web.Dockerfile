# The builder as a static site behind nginx, which also proxies /api/ to the prediction
# service, so the page and the API share one origin (no CORS, no HTTPS needed).
# Build from the repository root: docker build -f deploy/web.Dockerfile -t benzenoid-web .

FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# Relative, so the page calls /api/predict on whatever host serves it.
ENV VITE_PREDICT_URL=/api
RUN npm run build

FROM nginx:1.27-alpine
COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
