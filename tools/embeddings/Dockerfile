# Optional acceptance image only. The standard Anatomy Dockerfile is unchanged.
FROM node:24.21.0-bookworm-slim
WORKDIR /app
RUN corepack enable
COPY . .
RUN corepack pnpm --dir tools/embeddings/runtime install --ignore-workspace --frozen-lockfile --ignore-scripts
ENV EMBEDDING_RUNTIME_DIR=/app/tools/embeddings/runtime
ENV EMBEDDING_EXPORT_DIR=/models
CMD ["node", "scripts/test-embeddings-local-live.mjs"]
