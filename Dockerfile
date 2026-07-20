FROM node:20-alpine AS builder

WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm ci --only=production

COPY tsconfig.json ./
COPY src ./src

RUN npm run build

FROM node:20-alpine AS runtime

RUN addgroup -g 1001 -S nodejs && \
    adduser -S pulse -u 1001 -G nodejs

WORKDIR /app

COPY --from=builder --chown=pulse:nodejs /app/node_modules ./node_modules
COPY --from=builder --chown=pulse:nodejs /app/dist ./dist
COPY --from=builder --chown=pulse:nodejs /app/package.json ./

USER pulse

EXPOSE 3001

CMD ["node", "dist/src/index.js"]
