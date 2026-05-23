# syntax=docker/dockerfile:1.7
#
# R2DEX self-host image — multi-stage build.
#
#   Stage 1 (builder): install full deps, run `npm run build`, produce dist/
#   Stage 2 (runtime): copy dist/ + server/ + production deps, run server/index.mjs
#
# Build:   docker build -t r2dex .
# Run UI:  docker run --rm -p 8080:8080 r2dex
# Run all: docker run --rm -p 8080:8080 \
#            -e ENABLE_REGISTRAR=1 \
#            -e REGISTRAR_ACTIVE_WIF=... \
#            -e REGISTRAR_ID=1.2.xxxx \
#            -e REGISTRAR_NAME=your-registrar \
#            r2dex

# ---- Stage 1: build ---------------------------------------------------
FROM node:20-alpine AS builder

WORKDIR /app

# Install dependencies (use ci for reproducible builds from package-lock.json).
COPY package.json package-lock.json* ./
RUN npm ci --no-audit --no-fund

# Copy sources and build.
COPY . .
RUN npm run build

# ---- Stage 2: runtime -------------------------------------------------
FROM node:20-alpine AS runtime

WORKDIR /app
ENV NODE_ENV=production
ENV PORT=8080
ENV HOST=0.0.0.0

# Production-only install. The server uses Node built-ins for static
# serving; tsx is only needed if ENABLE_REGISTRAR=1.
COPY package.json package-lock.json* ./
RUN npm ci --omit=dev --no-audit --no-fund && \
    # Make sure tsx is present even though it's an optionalDependency
    # so ENABLE_REGISTRAR=1 works out of the box.
    npm install --no-save tsx@4 && \
    npm cache clean --force

# App artifacts
COPY --from=builder /app/dist ./dist
COPY server ./server
COPY api ./api

# Drop root.
RUN addgroup -S r2dex && adduser -S r2dex -G r2dex && chown -R r2dex:r2dex /app
USER r2dex

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1

CMD ["node", "server/index.mjs"]
