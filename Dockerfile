FROM node:26-bookworm-slim AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1 MV_STANDALONE=1
COPY package*.json ./
COPY apps/patient_web/package.json apps/patient_web/
COPY packages/health-domain/package.json packages/health-domain/
RUN npm ci --no-audit --no-fund && npm cache clean --force
COPY . .
RUN npm run build

FROM node:26-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000
COPY --from=build /app/apps/patient_web/.next/standalone ./
COPY --from=build /app/apps/patient_web/.next/static ./apps/patient_web/.next/static
COPY --from=build /app/apps/patient_web/public ./apps/patient_web/public
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=25s CMD ["node","-e","fetch('http://127.0.0.1:3000/').then(r=>process.exit(r.ok?0:1))"]
CMD ["node","apps/patient_web/server.js"]
