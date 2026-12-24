#!/bin/bash

echo "⚡ Starting ultra-fast low-RAM build (esbuild native)..."

# Reset oom_score_adj so child processes run normally
if [ -f "/proc/$$/oom_score_adj" ]; then
  echo 0 > /proc/$$/oom_score_adj 2>/dev/null || true
fi

# Free kernel page cache if running as root on VPS (WITHOUT stopping the live PM2 service)
if [ "$EUID" -eq 0 ] && [ -f "/proc/sys/vm/drop_caches" ]; then
  sync 2>/dev/null || true
  echo 3 > /proc/sys/vm/drop_caches 2>/dev/null || true
fi

# Ensure node_modules has react, lucide-react, and esbuild installed
if [ ! -d "node_modules/react" ] || [ ! -d "node_modules/lucide-react" ] || [ ! -x "./node_modules/.bin/esbuild" ]; then
  echo "📦 Installing required packages into node_modules..."
  env -u NODE_ENV npm install --include=dev --no-package-lock --no-audit --no-fund 2>/dev/null || \
  env -u NODE_ENV npm install --no-package-lock --no-audit --no-fund || true
fi

ESBUILD_BIN="./node_modules/.bin/esbuild"
if [ ! -x "$ESBUILD_BIN" ]; then
  ESBUILD_BIN="npx --yes esbuild"
fi

mkdir -p dist/assets

# 1. Copy pre-compiled Tailwind CSS
if [ -f "public/app.css" ]; then
  cp -f public/app.css dist/assets/app.css
elif [ -f "assets/prebuilt/assets/app.css" ]; then
  cp -f assets/prebuilt/assets/app.css dist/assets/app.css
fi

# 2. Bundle Express + Telegram Bot Backend FIRST (guarantees dist/server.cjs exists)
echo "⚡ Bundling backend server with native esbuild..."
if GOMAXPROCS=1 GOGC=30 $ESBUILD_BIN ./server.ts \
  --bundle \
  --platform=node \
  --format=cjs \
  --external:pdfkit \
  --external:vite \
  --outfile=dist/server.cjs; then
  mkdir -p assets/prebuilt
  cp -f dist/server.cjs assets/prebuilt/server.cjs 2>/dev/null || true
else
  echo "⚠️ Backend esbuild warning, checking prebuilt server bundle..."
  if [ -f "assets/prebuilt/server.cjs" ]; then
    cp -f assets/prebuilt/server.cjs dist/server.cjs
    echo "✅ Restored backend bundle from assets/prebuilt/server.cjs"
  fi
fi

# 3. Bundle React Frontend (takes ~0.8s, <40MB RAM, no Rollup/Vite needed)
echo "⚡ Bundling frontend UI with native esbuild..."
if GOMAXPROCS=1 GOGC=30 $ESBUILD_BIN src/main.tsx \
  --bundle \
  --minify \
  --format=esm \
  --target=es2020 \
  --loader:.css=empty \
  --define:process.env.NODE_ENV='"production"' \
  --outfile=dist/assets/app.js; then

  ASSET_VER="$(date +%s)"
  cat > dist/index.html << EOF
<!doctype html>
<html lang="fa">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Sanaei Telegram Bot Dashboard</title>
    <meta name="description" content="Admin dashboard and server integration with X-UI Sanaei panel, featuring a completely automated Telegram bot for account distribution, subscriptions, and billing." />
    <link rel="stylesheet" href="/assets/app.css?v=${ASSET_VER}" />
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/assets/app.js?v=${ASSET_VER}"></script>
  </body>
</html>
EOF

  mkdir -p assets/prebuilt/assets
  cp -f dist/index.html assets/prebuilt/index.html 2>/dev/null || true
  cp -f dist/assets/app.js assets/prebuilt/assets/app.js 2>/dev/null || true
  if [ -f "dist/assets/app.css" ]; then
    cp -f dist/assets/app.css assets/prebuilt/assets/app.css 2>/dev/null || true
  fi
else
  echo "⚠️ Frontend esbuild could not resolve packages, restoring prebuilt UI from assets/prebuilt..."
  if [ -f "assets/prebuilt/index.html" ]; then
    cp -f assets/prebuilt/index.html dist/index.html
    cp -rf assets/prebuilt/assets/* dist/assets/ 2>/dev/null || true
    echo "✅ Restored frontend UI from assets/prebuilt!"
  fi
fi

echo "✅ Ultra-fast build completed!"

# 4. If run standalone on VPS with PM2 (not called from update.sh/install.sh/restart.sh), ensure sanaei-bot is restarted & healthy
if [ "${SKIP_PM2_RESTART:-0}" != "1" ] && [ "$EUID" -eq 0 ] && command -v pm2 >/dev/null 2>&1 && [ -f "dist/server.cjs" ]; then
  CURR_DIR="$(pwd -P 2>/dev/null || pwd)"
  PORT_VAL=2020
  if [ -f ".env" ]; then
    ENV_PORT=$(grep "^PORT=" .env | cut -d '=' -f2 | tr -d ' ' | tr -d '\r')
    if [ -n "$ENV_PORT" ]; then
      PORT_VAL="$ENV_PORT"
    fi
  fi

  if pm2 describe sanaei-bot >/dev/null 2>&1 || [ -f ".env" ]; then
    echo "🔄 Reloading 'sanaei-bot' under PM2 on port ${PORT_VAL}..."
    pm2 delete sanaei-bot 2>/dev/null || true
    PORT=$PORT_VAL NODE_ENV=production pm2 start "$CURR_DIR/dist/server.cjs" \
      --name "sanaei-bot" -f --cwd "$CURR_DIR" \
      --node-args="--max-old-space-size=448" \
      --max-memory-restart 750M \
      --restart-delay 2000 \
      --max-restarts 50 || \
    PORT=$PORT_VAL NODE_ENV=production pm2 start "$CURR_DIR/dist/server.cjs" --name "sanaei-bot" -f --cwd "$CURR_DIR"
    pm2 save 2>/dev/null || true

    HEALTH_OK=0
    for i in 1 2 3 4 5 6 7 8; do
      sleep 1
      if curl -fsS --max-time 2 "http://127.0.0.1:${PORT_VAL}/api/health" >/dev/null 2>&1; then
        HEALTH_OK=1
        break
      fi
    done

    if [ "$HEALTH_OK" -eq 1 ]; then
      echo "✅ Panel & Bot are ONLINE and responding on port ${PORT_VAL}!"
    else
      echo "⚠️ Warning: Health check on port ${PORT_VAL} did not respond yet. Recent PM2 logs:"
      pm2 logs sanaei-bot --lines 25 --nostream 2>/dev/null || true
    fi
  fi
fi


