FROM node:20-alpine
WORKDIR /app
COPY package.json ./
# No npm dependencies: the app uses only Node's built-in modules.
COPY server.js ./
COPY lib ./lib
COPY src ./src
COPY public ./public
ENV PORT=3000 DATA_DIR=/app/data
EXPOSE 3000
CMD ["node", "server.js"]
