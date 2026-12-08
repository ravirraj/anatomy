FROM node:24.21.0-bookworm-slim AS dependencies
WORKDIR /app
RUN npm install --global pnpm@10.32.1
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile

FROM docker:28.5.2-cli AS docker-cli

FROM dependencies AS bootstrap
COPY --from=docker-cli /usr/local/bin/docker /usr/local/bin/docker
RUN npm install --prefix /opt/supabase supabase@2.121.0
ENV PATH="/opt/anatomy-bin:/opt/supabase/node_modules/.bin:${PATH}"
COPY --chmod=755 docker/docker-loopback.mjs /opt/anatomy-bin/docker
# Existing Windows checkouts may still have CRLF before Git refreshes the file.
RUN sed -i 's/\r$//' /opt/anatomy-bin/docker
COPY supabase ./supabase
COPY docker/bootstrap.mjs docker/forward-port.mjs ./docker/
ENTRYPOINT ["node", "docker/bootstrap.mjs"]

FROM dependencies AS development
COPY --chown=node:node . .
RUN chown node:node /app
USER node
ENV NEXT_TELEMETRY_DISABLED=1
ENTRYPOINT ["node", "docker/app.mjs"]
CMD ["pnpm", "exec", "next", "dev", "--hostname", "0.0.0.0", "--port", "3000"]
