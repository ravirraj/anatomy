FROM docker:28.5.2-cli AS docker-cli

FROM node:24.21.0-bookworm-slim AS bootstrap
WORKDIR /app
COPY --from=docker-cli /usr/local/bin/docker /usr/local/bin/docker
RUN npm install --prefix /opt/supabase supabase@2.121.0 \
  && npm install --prefix /app --no-save pg@8.23.1
ENV PATH="/opt/anatomy-bin:/opt/supabase/node_modules/.bin:${PATH}"
COPY --chmod=755 docker/docker-loopback.mjs /opt/anatomy-bin/docker
# Existing Windows checkouts may still have CRLF before Git refreshes the file.
RUN sed -i 's/\r$//' /opt/anatomy-bin/docker
COPY supabase ./supabase
COPY docker/bootstrap.mjs docker/forward-port.mjs ./docker/
ENTRYPOINT ["node", "docker/bootstrap.mjs"]

FROM node:24.21.0-bookworm-slim AS development
WORKDIR /app
RUN npm install --global pnpm@10.32.1
ENV PNPM_STORE_DIR=/pnpm-store NEXT_TELEMETRY_DISABLED=1
COPY package.json pnpm-lock.yaml ./
RUN mkdir -p /app/node_modules /app/.next /app/tools/embeddings/runtime/node_modules /pnpm-store \
  && pnpm install --frozen-lockfile --store-dir /pnpm-store \
  && node -e "const fs=require('fs'),c=require('crypto');fs.writeFileSync('/app/node_modules/.anatomy-deps-hash',c.createHash('sha256').update(fs.readFileSync('package.json')).update(fs.readFileSync('pnpm-lock.yaml')).digest('hex'))" \
  && chown -R node:node /app /pnpm-store
COPY --chown=node:node docker/app.mjs docker/forward-port.mjs ./docker/
USER node
ENTRYPOINT ["node", "docker/app.mjs"]
CMD ["pnpm", "exec", "next", "dev", "--hostname", "0.0.0.0", "--port", "3000"]
