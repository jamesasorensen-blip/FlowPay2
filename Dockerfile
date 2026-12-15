FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --include=dev --ignore-scripts --no-audit --no-fund
COPY index.html server.js manifest.json icon-192.png icon-512.png guest-fuel-averages.html ./
COPY private-banking.cjs ./
COPY scripts/private-banking*.js ./scripts/
COPY scripts/build-private-banking-assets.cjs ./scripts/
COPY scripts/build-guest-demo.mjs scripts/guest-date-format.txt scripts/guest-bill-controls.txt scripts/guest-dashboard-shortcuts.txt scripts/guest-workspace-runtime.txt scripts/guest-sample-workspace.txt scripts/guest-upcoming-paychecks-runtime.txt scripts/guest-tax-center.txt scripts/guest-tax-planning.txt ./scripts/
COPY scripts/guest-finance-model.txt scripts/guest-finance-ui.txt ./scripts/
COPY scripts/guest-financial-insights.txt scripts/guest-insights-detail.txt scripts/guest-insights-theme.css scripts/guest-design.css scripts/guest-navigation.txt ./scripts/
COPY scripts/guest-purchase-planner.txt scripts/guest-returns.txt ./scripts/
COPY scripts/guest-credit-debt.txt scripts/guest-debt-*.txt ./scripts/
COPY scripts/guest-shopping.txt scripts/guest-shopping-*.txt ./scripts/
COPY scripts/guest-fuel-travel*.txt ./scripts/
COPY scripts/guest-commute*.txt ./scripts/
COPY scripts/guest-payroll*.txt ./scripts/
COPY scripts/guest-fuel-vehicles.txt scripts/guest-vehicle-catalog.json.gz ./scripts/
COPY scripts/station-logos/*.svg ./scripts/station-logos/
COPY scripts/guest-recovery-*.txt ./scripts/
COPY scripts/guest-financial-accuracy.txt scripts/guest-calendar.* scripts/guest-money-planning.txt scripts/guest-planning-ui.txt ./scripts/
COPY scripts/guest-financial-definitions.txt scripts/guest-card-mouse-actions.txt scripts/guest-bill-form.txt ./scripts/
COPY scripts/guest-statement-model.txt scripts/guest-statement-ui.txt scripts/guest-statement.css ./scripts/
RUN npm run build:guest && npm run build:private-assets
COPY private-beta-preview.cjs ./
COPY test/guest-finance.test.js test/preview-finance.test.js test/private-beta-preview.test.js ./test/
RUN node --test test/guest-finance.test.js test/preview-finance.test.js test/private-beta-preview.test.js

FROM node:24-alpine
WORKDIR /app
COPY scripts/debt-logos/ ./scripts/debt-logos/
COPY scripts/vendor/planning-fonts/ ./scripts/vendor/planning-fonts/
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund
COPY --from=build /app/index.html /app/guest-demo.html /app/guest-fuel-averages.html /app/manifest.json /app/icon-192.png /app/icon-512.png /app/server.js /app/private-banking.cjs ./
COPY --from=build /app/scripts/private-banking.js /app/scripts/private-banking-model.js ./scripts/
COPY --from=build /app/.private-banking-assets ./.private-banking-assets
COPY notification-test.cjs private-beta-preview.cjs ./
COPY notification-test ./notification-test
EXPOSE 10000
USER node
CMD ["node", "server.js"]
