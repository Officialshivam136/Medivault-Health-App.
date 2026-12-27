FROM node:26-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci --no-audit --no-fund && npm cache clean --force
COPY tsconfig.json *.ts ./
RUN npx tsc --outDir dist && npm prune --omit=dev --no-audit --no-fund

FROM node:26-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app
COPY package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY schema.sql ./dist/schema.sql
COPY migrations/ ./dist/migrations/
USER node
EXPOSE 43189
HEALTHCHECK --interval=15s --timeout=7s --start-period=25s CMD ["node","-e","fetch('http://127.0.0.1:43189/api/v1/health').then(r=>process.exit(r.ok?0:1))"]
CMD ["node", "dist/main.js"]
