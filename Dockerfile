FROM node:24-alpine
WORKDIR /app
COPY package*.json ./
RUN npm install --omit=dev --ignore-scripts --no-audit --no-fund
COPY index.html server.js manifest.json icon-192.png icon-512.png guest-fuel-averages.html ./
COPY scripts/build-guest-demo.mjs scripts/guest-date-format.txt scripts/guest-bill-controls.txt scripts/guest-dashboard-shortcuts.txt scripts/guest-workspace-runtime.txt scripts/guest-sample-workspace.txt scripts/guest-upcoming-paychecks-runtime.txt scripts/guest-tax-center.txt scripts/guest-tax-planning.txt ./scripts/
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
COPY scripts/guest-financial-accuracy.txt scripts/guest-calendar.* ./scripts/
COPY scripts/guest-financial-definitions.txt scripts/guest-card-mouse-actions.txt scripts/guest-bill-form.txt ./scripts/
RUN node scripts/build-guest-demo.mjs
EXPOSE 10000
USER node
CMD ["node", "server.js"]
