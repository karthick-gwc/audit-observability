FROM node:20-alpine AS build

WORKDIR /app

COPY package*.json ./
RUN npm install

COPY . .
RUN npm run build

FROM node:20-alpine AS runtime

WORKDIR /app

COPY package*.json ./
RUN npm install --omit=dev

COPY --from=build /app/dist ./dist
COPY --from=build /app/src ./src
COPY --from=build /app/infra ./infra
COPY --from=build /app/test ./test
COPY --from=build /app/.env.example ./.env.example

EXPOSE 3001

CMD ["node", "-r", "dotenv/config", "dist/server.js"]
