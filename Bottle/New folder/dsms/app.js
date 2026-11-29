const authScreen = document.getElementById("auth-screen");
const appShell = document.getElementById("app-shell");
const authForm = document.getElementById("auth-form");
const authError = document.getElementById("auth-error");
const activityForm = document.getElementById("activity-form");
const modalBackdrop = document.getElementById("modal-backdrop");
const toastElement = document.getElementById("toast");
const pageContent = document.getElementById("page-content");
const currencySelect = document.getElementById("currency-select");
const viewTitles = { dashboard: "Overview", sales: "Transactions", inventory: "Inventory", reports: "Reports" };
const paymentMethods = ["Cash", "Mobile money", "Card", "Bank transfer", "Credit"];

let csrfToken = "";
let currentUser = null;
let activeView = "dashboard";
let products = [];
let currentTransactions = [];
let transactionQuery = "";
let authMode = "register";
let toastTimer;
let transactionSearchTimer;
let transactionRequest = 0;
let inventorySearch = "";
let reportPeriod = "month";

class ApiError extends Error {
    constructor(message, status) {
        super(message);
        this.status = status;
    }
}

async function api(action, options = {}) {
    const method = options.method || "GET";
    const headers = { Accept: "application/json" };
    const request = { method, headers, credentials: "same-origin" };
    if (method !== "GET") {
        headers["Content-Type"] = "application/json";
        headers["X-CSRF-Token"] = csrfToken;
        request.body = JSON.stringify(options.body || {});
    }
    let response;
    try {
        response = await fetch(`api.php?action=${encodeURIComponent(action)}${options.query || ""}`, request);
    } catch (error) {
        throw new ApiError("Could not reach the server. Make sure DSMS is running through PHP, then try again.", 0);
    }
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new ApiError(data.error || "The request could not be completed.", response.status);
    if (data.csrf) csrfToken = data.csrf;
    return data;
}

function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (character) => ({
        "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[character]);
}

function formatMoney(value) {
    const amount = Number(value) || 0;
    try {
        return new Intl.NumberFormat(undefined, {
            style: "currency",
            currency: currentUser?.currency || "KES",
            maximumFractionDigits: 0
        }).format(amount);
    } catch (error) {
        return `${currentUser?.currency || "KES"} ${amount.toLocaleString()}`;
    }
}

function formatQuantity(value) {
    return new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 }).format(Number(value) || 0);
}

function formatDate(value, options = { month: "short", day: "numeric" }) {
    if (!value) return "—";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return String(value);
    return new Intl.DateTimeFormat(undefined, options).format(date);
}

function dateInputValue(date = new Date()) {
    const localDate = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
    return localDate.toISOString().slice(0, 10);
}

function showToast(message) {
    toastElement.textContent = message;
    toastElement.classList.add("visible");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastElement.classList.remove("visible"), 3000);
}

function setAuthMode(mode) {
    authMode = mode;
    const login = mode === "login";
    document.getElementById("auth-title").textContent = login ? "Welcome back" : "Create your account";
    document.getElementById("auth-eyebrow").textContent = login ? "YOUR SHOP IS WAITING" : "YOUR SHOP STARTS HERE";
    document.getElementById("auth-description").textContent = login ? "Sign in to pick up where you left off." : "Set up a secure workspace for your business.";
    document.getElementById("auth-submit").textContent = login ? "Log in" : "Create account";
    document.getElementById("auth-switch-copy").textContent = login ? "New to DSMS?" : "Already have an account?";
    const switchButton = document.getElementById("auth-switch");
    switchButton.textContent = login ? "Create an account" : "Log in";
    switchButton.dataset.authMode = login ? "register" : "login";
    document.getElementById("auth-name-field").hidden = login;
    document.getElementById("auth-shop-field").hidden = login;
    document.getElementById("auth-currency-field").hidden = login;
    authForm.elements.name.required = !login;
    authForm.elements.shopName.required = !login;
    authError.hidden = true;
    authForm.reset();
    authForm.elements.currency.value = "KES";
    authForm.elements.password.autocomplete = login ? "current-password" : "new-password";
    authForm.elements.password.minLength = login ? 1 : 8;
}

function showAuth(message = "") {
    currentUser = null;
    appShell.hidden = true;
    authScreen.hidden = false;
    setAuthMode(authMode);
    authError.textContent = message;
    authError.hidden = !message;
}

function showWorkspace(user) {
    currentUser = user;
    authScreen.hidden = true;
    appShell.hidden = false;
    document.getElementById("store-name").textContent = user.shop_name;
    document.getElementById("breadcrumb-shop-name").textContent = user.shop_name;
    document.getElementById("owner-name").textContent = user.name;
    document.getElementById("owner-email").textContent = user.email;
    document.getElementById("profile-initials").textContent = user.name.split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
    currencySelect.value = user.currency;
    document.getElementById("today-label").textContent = formatDate(new Date(), { weekday: "short", month: "short", day: "numeric" });
    activeView = "dashboard";
    renderNavigation();
    loadView();
}

async function initialize() {
    try {
        const session = await api("session");
        if (session.user) showWorkspace(session.user);
        else showAuth();
    } catch (error) {
        showAuth(error.message);
    }
}

authForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!authForm.reportValidity()) return;
    authError.hidden = true;
    const formData = new FormData(authForm);
    const button = document.getElementById("auth-submit");
    button.disabled = true;
    button.textContent = authMode === "login" ? "Signing in…" : "Creating account…";
    try {
        const result = await api(authMode, {
            method: "POST",
            body: {
                name: formData.get("name"),
                shopName: formData.get("shopName"),
                email: formData.get("email"),
                password: formData.get("password"),
                currency: formData.get("currency")
            }
        });
        showWorkspace(result.user);
    } catch (error) {
        authError.textContent = error.message;
        authError.hidden = false;
    } finally {
        button.disabled = false;
        button.textContent = authMode === "login" ? "Log in" : "Create account";
    }
});

document.getElementById("auth-switch").addEventListener("click", (event) => setAuthMode(event.currentTarget.dataset.authMode));

function renderNavigation() {
    document.getElementById("breadcrumb-title").textContent = viewTitles[activeView];
    document.querySelectorAll(".nav-link[data-view]").forEach((button) => {
        const isActive = button.dataset.view === activeView;
        button.classList.toggle("active", isActive);
        if (isActive) button.setAttribute("aria-current", "page");
        else button.removeAttribute("aria-current");
    });
}

async function loadView() {
    renderNavigation();
    pageContent.innerHTML = `<div class="loading-state"><span class="loading-mark">d</span><p>Loading your shop…</p></div>`;
    try {
        if (activeView === "dashboard") {
            const data = await api("dashboard");
            renderDashboard(data);
        } else if (activeView === "sales") {
            await loadTransactions();
        } else if (activeView === "inventory") {
            await loadInventory();
        } else if (activeView === "reports") {
            const data = await api("reports", { query: `&period=${encodeURIComponent(reportPeriod)}` });
            renderReports(data);
        }
    } catch (error) {
        if (error.status === 401) {
            showAuth("Your session ended. Log in to continue.");
            return;
        }
        pageContent.innerHTML = `<section class="panel error-panel"><h2>Could not load this page</h2><p>${escapeHtml(error.message)}</p><button class="button" type="button" data-action="retry">Try again</button></section>`;
    }
}

function pageHeading(eyebrow, title, description, buttons = "") {
    return `<div class="page-heading"><div><p class="eyebrow">${escapeHtml(eyebrow)}</p><h1>${escapeHtml(title)}</h1><p>${escapeHtml(description)}</p></div>${buttons ? `<div class="button-row">${buttons}</div>` : ""}</div>`;
}

function actionButton(action, label, secondary = false) {
    return `<button class="button${secondary ? " secondary" : ""}" type="button" data-action="${action}"><span class="plus" aria-hidden="true">+</span>${escapeHtml(label)}</button>`;
}

function statCard(label, value, icon, foot, color = "") {
    return `<article class="stat-card"><div class="stat-top"><span>${escapeHtml(label)}</span><span class="stat-icon ${color}">${icon}</span></div><div class="stat-value">${escapeHtml(value)}</div><div class="stat-foot">${foot}</div></article>`;
}

function renderDashboard(data) {
    const totals = data.totals;
    const period = formatDate(data.period.start, { month: "long", year: "numeric" });
    const buttons = `${actionButton("expense", "Add expense", true)}${actionButton("sale", "Record a sale")}`;
    const grossTone = totals.grossProfit >= 0 ? "positive" : "negative";
    const netTone = totals.netProfit >= 0 ? "positive" : "negative";
    pageContent.innerHTML = `${pageHeading(period.toUpperCase(), "Your shop, at a glance.", "A live picture of your sales, costs, and stock.", buttons)}
        <div class="stats-grid">
            ${statCard("Sales this month", formatMoney(totals.sales), "↗", `${totals.productCount} products tracked`)}
            ${statCard("Cost of goods sold", formatMoney(totals.costOfGoods), "▦", "Stock cost on completed sales", "gold")}
            ${statCard("Gross profit", formatMoney(totals.grossProfit), "◈", `<span class="${grossTone}">${totals.sales ? `${((totals.grossProfit / totals.sales) * 100).toFixed(1)}% gross margin` : "No sales yet"}</span>`, "gray")}
            ${statCard("Net profit", formatMoney(totals.netProfit), "⌁", `<span class="${netTone}">${formatMoney(totals.expenses)} operating and stock expenses</span>`, totals.netProfit < 0 ? "coral" : "")}
        </div>
        <div class="content-grid">
            <section class="panel chart-panel"><div class="panel-heading"><div><h2>Money movement</h2><p>Daily sales and expenses · last 7 days</p></div><div class="chart-legend"><span class="legend-item"><span class="legend-dot"></span>Sales</span><span class="legend-item"><span class="legend-dot expense"></span>Expenses</span></div></div><div class="chart-wrap"><canvas id="money-chart" aria-label="Bar chart showing sales and expenses for the last seven days"></canvas></div></section>
            <section class="panel"><div class="panel-heading"><div><h2>Stock to watch</h2><p>${data.lowStock.length ? `${data.totals.lowStockCount} items at reorder level` : "All products are above reorder level"}</p></div><button class="text-button" type="button" data-view="inventory">View inventory →</button></div><div class="stock-list">${renderLowStockRows(data.lowStock)}</div></section>
        </div>
        <section class="panel table-panel"><div class="panel-heading"><div><h2>Recent activity</h2><p>Latest sales and expenses</p></div><button class="text-button" type="button" data-view="sales">All transactions →</button></div><div class="table-scroll">${transactionTable(data.recent, "No activity yet. Record your first sale or expense.")}</div></section>
        <div class="dashboard-foot"><span>${formatQuantity(totals.unitCount)} units across ${totals.productCount} products</span><span>Inventory retail value: ${formatMoney(totals.retailValue)}</span></div>`;
    drawMoneyChart(data.chart);
}

function renderLowStockRows(items) {
    if (!items.length) return `<div class="stock-empty">Add your products in Inventory to start tracking stock.</div>`;
    return items.map((item, index) => `<div class="stock-row">${productThumb(item, index)}<div class="stock-copy"><strong>${escapeHtml(item.name)}</strong><small>${escapeHtml(item.category)}</small></div><span class="stock-qty ${Number(item.stock) <= 1 ? "critical" : ""}">${formatQuantity(item.stock)} ${escapeHtml(item.unit)} left</span></div>`).join("");
}

function productThumb(product, index) {
    return `<span class="product-thumb c${(index % 4) + 1}" aria-hidden="true">${escapeHtml((product.name || "?").slice(0, 1))}</span>`;
}

function transactionTable(transactions, emptyMessage = "No transactions yet.") {
    if (!transactions.length) return `<table class="data-table"><tbody><tr><td class="empty-row" colspan="5">${escapeHtml(emptyMessage)}</td></tr></tbody></table>`;
    return `<table class="data-table"><thead><tr><th>ACTIVITY</th><th>CATEGORY</th><th>PAYMENT</th><th>DATE</th><th>AMOUNT</th><th></th></tr></thead><tbody>${transactions.map((transaction) => {
        const isSale = transaction.type === "sale";
        const isVoided = Boolean(transaction.voided_at);
        const typeLabel = isSale ? (isVoided ? "Voided sale" : "Sale") : "Expense";
        const action = isSale && !isVoided
            ? `<button class="row-action danger-action" type="button" data-action="void-sale" data-id="${Number(transaction.id)}">Void</button>`
            : (!isSale && !transaction.source_type ? `<button class="row-action danger-action" type="button" data-action="void-expense" data-id="${Number(transaction.id)}">Void</button>` : "");
        return `<tr class="${isVoided ? "voided-row" : ""}"><td><span class="type-pill ${isSale ? "" : "expense"}">${typeLabel}</span> &nbsp;${escapeHtml(transaction.label)}</td><td>${escapeHtml(transaction.category || "Other")}</td><td>${escapeHtml(transaction.payment_method || "—")}</td><td>${formatDate(transaction.happened_at)}</td><td class="${isSale && !isVoided ? "amount-positive" : "amount-negative"}">${isSale ? "+" : "−"}${formatMoney(transaction.amount)}</td><td>${action}</td></tr>`;
    }).join("")}</tbody></table>`;
}

function drawMoneyChart(chart) {
    const canvas = document.getElementById("money-chart");
    if (!canvas || !chart) return;
    const bounds = canvas.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    const ratio = window.devicePixelRatio || 1;
    canvas.width = Math.round(bounds.width * ratio);
    canvas.height = Math.round(bounds.height * ratio);
    const context = canvas.getContext("2d");
    context.scale(ratio, ratio);
    const width = bounds.width;
    const height = bounds.height;
    const padding = { top: 10, right: 12, bottom: 25, left: 42 };
    const chartWidth = width - padding.left - padding.right;
    const chartHeight = height - padding.top - padding.bottom;
    const today = new Date();
    const days = [];
    const totals = new Map();
    for (let offset = 6; offset >= 0; offset -= 1) {
        const date = new Date(today);
        date.setDate(date.getDate() - offset);
        const key = dateInputValue(date);
        days.push({ key, label: new Intl.DateTimeFormat(undefined, { weekday: "short" }).format(date) });
        totals.set(key, { sales: 0, expenses: 0 });
    }
    chart.sales.forEach((item) => { if (totals.has(item.day)) totals.get(item.day).sales = Number(item.amount); });
    chart.expenses.forEach((item) => { if (totals.has(item.day)) totals.get(item.day).expenses = Number(item.amount); });
    const maximum = Math.max(1, ...Array.from(totals.values()).flatMap((day) => [day.sales, day.expenses]));
    context.clearRect(0, 0, width, height);
    context.font = "9px DM Sans, sans-serif";
    context.textBaseline = "middle";
    for (let line = 0; line <= 3; line += 1) {
        const y = padding.top + (chartHeight / 3) * line;
        const value = maximum * (1 - line / 3);
        context.strokeStyle = "#edf0ec";
        context.beginPath();
        context.moveTo(padding.left, y);
        context.lineTo(width - padding.right, y);
        context.stroke();
        context.fillStyle = "#9aa39d";
        context.textAlign = "right";
        context.fillText(new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 0 }).format(value), padding.left - 8, y);
    }
    const groupWidth = chartWidth / days.length;
    const barWidth = Math.min(13, groupWidth * .24);
    days.forEach((day, index) => {
        const values = totals.get(day.key);
        const center = padding.left + groupWidth * (index + .5);
        const salesHeight = (values.sales / maximum) * chartHeight;
        const expenseHeight = (values.expenses / maximum) * chartHeight;
        context.fillStyle = "#315b43";
        context.fillRect(center - barWidth - 2, padding.top + chartHeight - salesHeight, barWidth, salesHeight);
        context.fillStyle = "#e7775c";
        context.fillRect(center + 2, padding.top + chartHeight - expenseHeight, barWidth, expenseHeight);
        context.fillStyle = "#89938c";
        context.textAlign = "center";
        context.fillText(day.label, center, height - 10);
    });
}

async function loadInventory() {
    const result = await api("products");
    products = result.products;
    currentUser.currency = result.currency;
    renderInventory();
}

function renderInventory() {
    const low = products.filter((product) => Number(product.stock) <= Number(product.low_stock));
    const totalUnits = products.reduce((sum, product) => sum + Number(product.stock), 0);
    const retailValue = products.reduce((sum, product) => sum + Number(product.stock) * Number(product.selling_price), 0);
    const visibleProducts = products.filter((product) => `${product.name} ${product.category} ${product.sku || ""}`.toLowerCase().includes(inventorySearch));
    pageContent.innerHTML = `${pageHeading("YOUR PRODUCTS", "Inventory", "Track stock, costs, selling prices, and restocks.", actionButton("product", "Add product"))}
        <div class="stats-grid">
            ${statCard("Active products", products.length, "▤", "Products in your catalogue", "gray")}
            ${statCard("Units on hand", formatQuantity(totalUnits), "▦", "Combined stock quantity")}
            ${statCard("Need restocking", low.length, "!", "At or below reorder level", low.length ? "coral" : "gold")}
            ${statCard("Inventory at retail", formatMoney(retailValue), "◈", "Based on selling prices", "gold")}
        </div>
        <section class="panel table-panel"><div class="panel-heading"><div><h2>Product list</h2><p>Sale and stock changes are recorded automatically</p></div><label class="search-wrap"><span aria-hidden="true">⌕</span><input class="search-input" id="inventory-search" type="search" value="${escapeHtml(inventorySearch)}" placeholder="Find a product" aria-label="Search inventory"></label></div><div class="table-scroll"><table class="data-table inventory-table"><thead><tr><th>PRODUCT</th><th>SKU</th><th>CATEGORY</th><th>COST</th><th>SELLING PRICE</th><th>IN STOCK</th><th>REORDER AT</th><th>ACTIONS</th></tr></thead><tbody id="inventory-rows">${inventoryRows(visibleProducts)}</tbody></table></div></section>`;
}

function inventoryRows(items) {
    if (!items.length) return `<tr><td class="empty-row" colspan="8">${products.length ? "No matching products found." : "No products yet. Add your first product to start tracking stock."}</td></tr>`;
    return items.map((product) => {
        const index = products.findIndex((item) => item.id === product.id);
        const isLow = Number(product.stock) <= Number(product.low_stock);
        return `<tr><td><span class="inventory-name">${productThumb(product, index)}${escapeHtml(product.name)}</span></td><td>${escapeHtml(product.sku || "—")}</td><td>${escapeHtml(product.category)}</td><td>${formatMoney(product.cost_price)}</td><td>${formatMoney(product.selling_price)}</td><td class="${isLow ? "stock-low" : "stock-good"}">${formatQuantity(product.stock)} ${escapeHtml(product.unit)}${isLow ? " · Low" : ""}</td><td>${formatQuantity(product.low_stock)} ${escapeHtml(product.unit)}</td><td><div class="row-actions"><button class="row-action" type="button" data-action="restock" data-product-id="${Number(product.id)}">Restock</button><button class="row-action" type="button" data-action="adjust-stock" data-product-id="${Number(product.id)}">Adjust</button><button class="row-action" type="button" data-action="edit-product" data-product-id="${Number(product.id)}">Edit</button><button class="row-action danger-action" type="button" data-action="archive-product" data-product-id="${Number(product.id)}">Archive</button></div></td></tr>`;
    }).join("");
}

async function loadTransactions(search = "") {
    const requestId = ++transactionRequest;
    transactionQuery = search;
    const filter = document.getElementById("transaction-filter")?.value || "all";
    const result = await api("transactions", { query: `&type=${encodeURIComponent(filter)}&search=${encodeURIComponent(search)}` });
    if (requestId !== transactionRequest || activeView !== "sales") return;
    currentTransactions = result.transactions;
    renderTransactions();
}

function renderTransactions() {
    const sales = currentTransactions.filter((transaction) => transaction.type === "sale" && !transaction.voided_at);
    const expenses = currentTransactions.filter((transaction) => transaction.type === "expense" && !transaction.voided_at);
    const salesTotal = sales.reduce((sum, item) => sum + Number(item.amount), 0);
    const expenseTotal = expenses.reduce((sum, item) => sum + Number(item.amount), 0);
    pageContent.innerHTML = `${pageHeading("SHOP ACTIVITY", "Transactions", "Every sale, expense, and correction in one ledger.", `${actionButton("expense", "Add expense", true)}${actionButton("sale", "Record a sale")}`)}
        <div class="stats-grid transaction-stats">
            ${statCard("Sales shown", formatMoney(salesTotal), "↗", `${sales.length} completed sales`)}
            ${statCard("Expenses shown", formatMoney(expenseTotal), "↘", `${expenses.length} expenses`, "coral")}
            ${statCard("Net shown", formatMoney(salesTotal - expenseTotal), "◈", "Sales less expenses", "gold")}
            ${statCard("Ledger entries", currentTransactions.length, "▤", "Newest entries first", "gray")}
        </div>
        <section class="panel table-panel"><div class="panel-heading"><div><h2>All transactions</h2><p>Completed sales can be voided with a reason; the stock is returned automatically.</p></div><div class="filter-bar"><label class="search-wrap"><span aria-hidden="true">⌕</span><input class="search-input" id="transaction-search" type="search" value="${escapeHtml(transactionQuery)}" placeholder="Search transactions" aria-label="Search transactions"></label><select class="filter-select" id="transaction-filter" aria-label="Filter transactions"><option value="all">All activity</option><option value="sale">Sales</option><option value="expense">Expenses</option></select><button class="button secondary" type="button" data-action="export">↓ CSV</button></div></div><div class="table-scroll" id="transaction-table">${transactionTable(currentTransactions, "No matching transactions. Record a sale or expense to get started.")}</div></section>`;
}

async function loadReports() {
    const data = await api("reports", { query: `&period=${encodeURIComponent(reportPeriod)}` });
    renderReports(data);
}

function renderReports(data) {
    const totals = data.totals;
    const rangeLabel = data.period === "year" ? "This year" : data.period === "last_month" ? "Last month" : formatDate(data.start, { month: "long", year: "numeric" });
    const buttons = `<label class="report-period-label"><span class="sr-only">Reporting period</span><select id="report-period" class="filter-select"><option value="month" ${data.period === "month" ? "selected" : ""}>This month</option><option value="last_month" ${data.period === "last_month" ? "selected" : ""}>Last month</option><option value="year" ${data.period === "year" ? "selected" : ""}>This year</option></select></label><button class="button secondary" type="button" data-action="export">↓ Export CSV</button>`;
    const topCategories = data.expenseCategories.slice(0, 6);
    const bestSellers = data.bestSellers;
    pageContent.innerHTML = `${pageHeading("SALES · COSTS · PROFIT", "Reports", "Understand what you sold, what it cost, and what you kept.", buttons)}
        <div class="report-range">${escapeHtml(rangeLabel)} <span>${formatDate(data.start, { month: "short", day: "numeric", year: "numeric" })} – ${formatDate(data.end, { month: "short", day: "numeric", year: "numeric" })}</span></div>
        <div class="reports-grid">
            <article class="report-card"><p class="report-label">Sales revenue</p><strong>${formatMoney(totals.sales)}</strong><small>Completed sales, excluding voids</small></article>
            <article class="report-card"><p class="report-label">Cost of goods sold</p><strong>${formatMoney(totals.costOfGoods)}</strong><small>Cost snapshots from each sale</small></article>
            <article class="report-card"><p class="report-label">Gross profit</p><strong class="${totals.grossProfit < 0 ? "loss-value" : ""}">${formatMoney(totals.grossProfit)}</strong><small>Sales revenue less cost of goods</small></article>
            <article class="report-card"><p class="report-label">Operating and stock expenses</p><strong>${formatMoney(totals.expenses)}</strong><small>Recorded expenses for the period</small></article>
            <article class="report-card net-report"><p class="report-label">Net profit / loss</p><strong class="${totals.netProfit < 0 ? "loss-value" : "profit-value"}">${formatMoney(totals.netProfit)}</strong><small>Gross profit less all expenses</small></article>
        </div>
        <div class="content-grid">
            <section class="panel"><div class="panel-heading"><div><h2>Best sellers</h2><p>Ranked by units sold during ${escapeHtml(rangeLabel.toLowerCase())}</p></div></div><div class="table-scroll"><table class="data-table"><thead><tr><th>PRODUCT</th><th>UNITS SOLD</th><th>REVENUE</th></tr></thead><tbody>${bestSellers.length ? bestSellers.map((item) => `<tr><td>${escapeHtml(item.name)}</td><td>${formatQuantity(item.quantity)}</td><td>${formatMoney(item.revenue)}</td></tr>`).join("") : `<tr><td class="empty-row" colspan="3">Record sales to see your best sellers.</td></tr>`}</tbody></table></div></section>
            <section class="panel"><div class="panel-heading"><div><h2>Expense categories</h2><p>${escapeHtml(rangeLabel)}</p></div></div><div class="stock-list">${topCategories.length ? topCategories.map((item) => `<div class="stock-row"><div class="stock-copy"><strong>${escapeHtml(item.category)}</strong><small>Recorded expenses</small></div><strong>${formatMoney(item.amount)}</strong></div>`).join("") : `<div class="stock-empty">No expenses recorded during this period.</div>`}</div></section>
        </div>`;
}

function field(label, name, input, full = false) {
    return `<div class="field${full ? " full" : ""}"><label for="field-${name}">${label}</label>${input}</div>`;
}

function paymentOptions(selected = "cash") {
    const values = ["cash", "mobile_money", "card", "bank_transfer", "credit"];
    const labels = ["Cash", "Mobile money", "Card", "Bank transfer", "Credit"];
    return values.map((value, index) => `<option value="${value}" ${value === selected ? "selected" : ""}>${labels[index]}</option>`).join("");
}

function categoryOptions(selected = "Other", allowStock = false) {
    const categories = ["Stock", "Supplies", "Transport", "Utilities", "Rent", "Wages", "Fees", "Other"].filter((category) => allowStock || category !== "Stock");
    return categories.map((category) => `<option ${category === selected ? "selected" : ""}>${category}</option>`).join("");
}

function modalConfig(title, eyebrow, type, body) {
    document.getElementById("modal-title").textContent = title;
    document.getElementById("modal-eyebrow").textContent = eyebrow;
    activityForm.dataset.type = type;
    activityForm.innerHTML = `<div class="form-grid">${body}</div>`;
    modalBackdrop.hidden = false;
    activityForm.querySelector("input, select, textarea")?.focus();
}

function saleLineHtml(selectedId = "") {
    const available = products.filter((product) => Number(product.stock) > 0);
    if (!available.length) return `<p class="stock-empty field full">No products are in stock. Add or restock a product first.</p>`;
    const selected = available.some((product) => String(product.id) === String(selectedId)) ? String(selectedId) : String(available[0].id);
    return `<div class="sale-item-row"><select class="sale-product-select" name="productId" aria-label="Sale product" required>${available.map((product) => `<option value="${Number(product.id)}" data-price="${Number(product.selling_price)}" data-stock="${Number(product.stock)}" data-unit="${escapeHtml(product.unit)}" ${String(product.id) === selected ? "selected" : ""}>${escapeHtml(product.name)} · ${formatMoney(product.selling_price)} · ${formatQuantity(product.stock)} ${escapeHtml(product.unit)} in stock</option>`).join("")}</select><input name="quantity" type="number" min="0.001" step="0.001" value="1" aria-label="Quantity" required><button class="icon-button remove-sale-line" type="button" data-action="remove-sale-line" aria-label="Remove sale item">×</button></div>`;
}

async function openModal(type, productId = "") {
    if (["sale", "product", "inventory", "restock", "adjust_stock", "edit_product"].includes(type) && !products.length) {
        try {
            const result = await api("products");
            products = result.products;
        } catch (error) {
            showToast(error.message);
            return;
        }
    }
    const product = products.find((item) => Number(item.id) === Number(productId));
    if (type === "sale") {
        const lines = products.some((item) => Number(item.stock) > 0) ? saleLineHtml() : `<p class="stock-empty field full">No products are in stock. Add or restock a product first.</p>`;
        modalConfig("Record a sale", "MONEY IN", "sale", `${field("Items", "sale-items", `<div class="sale-items" id="sale-items">${lines}</div><button class="text-button add-sale-line" type="button" data-action="add-sale-line">+ Add another product</button>`, true)}${field("Discount", "discount", `<input id="field-discount" name="discount" type="number" min="0" step="1" value="0">`)}${field("Payment method", "paymentMethod", `<select id="field-payment" name="paymentMethod">${paymentOptions()}</select>`)}${field("Note or customer reference", "note", `<input id="field-note" name="note" type="text" maxlength="200" placeholder="Optional">`, true)}<div class="form-total"><span>Amount due</span><strong id="sale-total">${formatMoney(0)}</strong></div>${field("", "sale-submit", `<div class="form-actions"><button class="button secondary" type="button" data-action="close-modal">Cancel</button><button class="button" type="submit" ${products.some((item) => Number(item.stock) > 0) ? "" : "disabled"}>Save sale</button></div>`, true)}`);
        updateSaleTotal();
        return;
    }
    if (type === "expense") {
        modalConfig("Add an expense", "MONEY OUT", "expense", `${field("Description", "description", `<input id="field-description" name="description" type="text" maxlength="160" placeholder="e.g. Delivery fuel" required>`, true)}${field("Category", "category", `<select id="field-category" name="category">${categoryOptions("Supplies")}</select>`)}${field("Amount", "amount", `<input id="field-amount" name="amount" type="number" min="1" step="1" placeholder="0" required>`)}${field("Payment method", "paymentMethod", `<select id="field-payment" name="paymentMethod">${paymentOptions()}</select>`)}${field("Date", "date", `<input id="field-date" name="date" type="date" value="${dateInputValue()}" required>`)}${field("", "expense-submit", `<div class="form-actions"><button class="button secondary" type="button" data-action="close-modal">Cancel</button><button class="button" type="submit">Save expense</button></div>`, true)}`);
        return;
    }
    if (type === "product" || type === "edit_product") {
        const editing = type === "edit_product";
        if (editing && !product) return showToast("Product not found. Refresh inventory and try again.");
        const p = product || {};
        const body = `${field("Product name", "name", `<input id="field-name" name="name" type="text" maxlength="120" value="${escapeHtml(p.name || "")}" required>`)}${field("SKU / barcode", "sku", `<input id="field-sku" name="sku" type="text" maxlength="50" value="${escapeHtml(p.sku || "")}" placeholder="Optional">`)}${field("Category", "category", `<select id="field-category" name="category">${categoryOptions(p.category || "Other", true)}</select>`)}${field("Unit", "unit", `<input id="field-unit" name="unit" type="text" maxlength="20" value="${escapeHtml(p.unit || "pcs")}" placeholder="pcs, kg, L" required>`)}${field("Cost price per unit", "costPrice", `<input id="field-cost" name="costPrice" type="number" min="0" step="1" value="${editing ? Number(p.cost_price) : ""}" required>`)}${field("Selling price per unit", "sellingPrice", `<input id="field-selling" name="sellingPrice" type="number" min="0" step="1" value="${editing ? Number(p.selling_price) : ""}" required>`)}${editing ? field("Current stock", "currentStock", `<input type="text" value="${formatQuantity(p.stock)} ${escapeHtml(p.unit)}" disabled><span class="form-hint">Use Adjust stock to correct the physical count.</span>`) : field("Opening stock", "stock", `<input id="field-stock" name="stock" type="number" min="0" step="0.001" value="0" required>`)}${field("Low-stock alert at", "lowStock", `<input id="field-low-stock" name="lowStock" type="number" min="0" step="0.001" value="${editing ? Number(p.low_stock) : 5}" required>`, true)}<input name="id" type="hidden" value="${editing ? Number(p.id) : ""}"><div class="field full"><div class="form-actions"><button class="button secondary" type="button" data-action="close-modal">Cancel</button><button class="button" type="submit">${editing ? "Save changes" : "Add product"}</button></div></div>`;
        modalConfig(editing ? "Edit product" : "Add a product", editing ? "PRODUCT DETAILS" : "NEW INVENTORY", editing ? "edit_product" : "product", body);
        return;
    }
    if (type === "restock") {
        if (!product) return showToast("Product not found. Refresh inventory and try again.");
        modalConfig("Restock product", "INVENTORY UPDATE", "restock", `<div class="form-total"><span>${escapeHtml(product.name)} · Current stock</span><strong>${formatQuantity(product.stock)} ${escapeHtml(product.unit)}</strong></div>${field("Quantity added", "quantity", `<input id="field-quantity" name="quantity" type="number" min="0.001" step="0.001" value="1" required>`)}${field("Cost per unit", "unitCost", `<input id="field-unit-cost" name="unitCost" type="number" min="0" step="1" value="${Number(product.cost_price)}" required>`)}${field("Payment method", "paymentMethod", `<select id="field-payment" name="paymentMethod">${paymentOptions()}</select>`)}${field("Note", "note", `<input id="field-note" name="note" type="text" maxlength="200" placeholder="Optional">`, true)}<p class="form-hint field full">The purchase is recorded as a stock expense and added to inventory.</p><div class="field full"><div class="form-actions"><button class="button secondary" type="button" data-action="close-modal">Cancel</button><button class="button" type="submit">Save restock</button></div></div><input name="productId" type="hidden" value="${Number(product.id)}">`);
        return;
    }
    if (type === "adjust_stock") {
        if (!product) return showToast("Product not found. Refresh inventory and try again.");
        modalConfig("Adjust stock count", "INVENTORY AUDIT", "adjust_stock", `<div class="form-total"><span>${escapeHtml(product.name)} · Current stock</span><strong>${formatQuantity(product.stock)} ${escapeHtml(product.unit)}</strong></div>${field("Physical count", "stock", `<input id="field-stock" name="stock" type="number" min="0" step="0.001" value="${Number(product.stock)}" required>`, true)}${field("Reason for adjustment", "note", `<input id="field-note" name="note" type="text" maxlength="200" placeholder="e.g. Damaged goods or stocktake" required>`, true)}<div class="field full"><div class="form-actions"><button class="button secondary" type="button" data-action="close-modal">Cancel</button><button class="button" type="submit">Save adjustment</button></div></div><input name="productId" type="hidden" value="${Number(product.id)}">`);
        return;
    }
    if (type === "void_sale" || type === "void_expense") {
        const transaction = currentTransactions.find((item) => Number(item.id) === Number(productId));
        if (!transaction) return showToast("Transaction not found. Refresh and try again.");
        const label = type === "void_sale" ? "Voiding a sale returns its items to stock and removes it from profit totals." : "Voiding this expense removes it from profit totals. This action is recorded.";
        modalConfig(type === "void_sale" ? "Void this sale?" : "Void this expense?", "CORRECT A TRANSACTION", type, `<p class="field full">${escapeHtml(label)}</p><div class="form-total"><span>${escapeHtml(transaction.label)}</span><strong>${formatMoney(transaction.amount)}</strong></div>${field("Reason", "reason", `<input id="field-reason" name="reason" type="text" maxlength="200" required placeholder="Enter a reason for the audit log">`, true)}<input name="id" type="hidden" value="${Number(transaction.id)}"><div class="field full"><div class="form-actions"><button class="button secondary" type="button" data-action="close-modal">Cancel</button><button class="button danger-button" type="submit">Confirm void</button></div></div>`);
    }
}

function updateSaleTotal() {
    const total = document.getElementById("sale-total");
    if (!total) return;
    let subtotal = 0;
    activityForm.querySelectorAll(".sale-item-row").forEach((row) => {
        const option = row.querySelector("select").selectedOptions[0];
        const price = Number(option?.dataset.price) || 0;
        const quantity = Number(row.querySelector('[name="quantity"]').value) || 0;
        subtotal += Math.round(price * quantity);
    });
    const discount = Number(activityForm.elements.discount?.value) || 0;
    total.textContent = formatMoney(Math.max(0, subtotal - discount));
}

function closeModal() {
    modalBackdrop.hidden = true;
    activityForm.innerHTML = "";
}

async function submitActivity(event) {
    event.preventDefault();
    if (!activityForm.reportValidity()) return;
    const formData = new FormData(activityForm);
    const type = activityForm.dataset.type;
    const submitButton = activityForm.querySelector('button[type="submit"]');
    if (submitButton) submitButton.disabled = true;
    try {
        let action = type;
        let body = {};
        if (type === "sale") {
            body = {
                items: Array.from(activityForm.querySelectorAll(".sale-item-row"), (row) => ({ productId: Number(row.querySelector('[name="productId"]').value), quantity: Number(row.querySelector('[name="quantity"]').value) })),
                discount: Number(formData.get("discount") || 0), paymentMethod: formData.get("paymentMethod"), note: formData.get("note")
            };
        } else if (type === "expense") {
            body = Object.fromEntries(["description", "category", "amount", "paymentMethod", "date"].map((key) => [key, formData.get(key)]));
        } else if (type === "product") {
            body = Object.fromEntries(["name", "sku", "category", "unit", "costPrice", "sellingPrice", "stock", "lowStock"].map((key) => [key, key === "stock" || key === "costPrice" || key === "sellingPrice" || key === "lowStock" ? Number(formData.get(key)) : formData.get(key)]));
        } else if (type === "edit_product") {
            action = "product_update";
            body = Object.fromEntries(["id", "name", "sku", "category", "unit", "costPrice", "sellingPrice", "lowStock"].map((key) => [key, ["id", "costPrice", "sellingPrice", "lowStock"].includes(key) ? Number(formData.get(key)) : formData.get(key)]));
        } else if (type === "restock") {
            body = { productId: Number(formData.get("productId")), quantity: Number(formData.get("quantity")), unitCost: Number(formData.get("unitCost")), paymentMethod: formData.get("paymentMethod"), note: formData.get("note") };
        } else if (type === "adjust_stock") {
            body = { productId: Number(formData.get("productId")), stock: Number(formData.get("stock")), note: formData.get("note") };
        } else if (type === "void_sale" || type === "void_expense") {
            action = type;
            body = { id: Number(formData.get("id")), reason: formData.get("reason") };
        }
        await api(action, { method: "POST", body });
        closeModal();
        showToast(activitySuccessMessage(type));
        await loadView();
    } catch (error) {
        showToast(error.message);
        if (submitButton) submitButton.disabled = false;
    }
}

function activitySuccessMessage(type) {
    return ({ sale: "Sale saved and stock updated.", expense: "Expense saved.", product: "Product added to inventory.", edit_product: "Product details updated.", restock: "Stock updated and purchase recorded.", adjust_stock: "Stock count adjusted.", void_sale: "Sale voided and stock returned.", void_expense: "Expense voided." })[type] || "Update saved.";
}

async function exportTransactions() {
    try {
        const result = await api("transactions", { query: "&type=all" });
        const rows = [["Date", "Type", "Reference", "Category", "Payment method", "Amount", "Currency", "Status"]];
        result.transactions.forEach((item) => rows.push([item.happened_at, item.type, item.label, item.category, item.payment_method, item.amount, result.currency, item.voided_at ? "Voided" : "Complete"]));
        const csv = rows.map((row) => row.map((value) => `"${String(value ?? "").replace(/"/g, '""')}"`).join(",")).join("\r\n");
        const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
        const link = document.createElement("a");
        link.href = url;
        link.download = `dsms-transactions-${dateInputValue()}.csv`;
        link.click();
        URL.revokeObjectURL(url);
        showToast("Your transaction report is ready.");
    } catch (error) {
        showToast(error.message);
    }
}

async function updateCurrency(currency) {
    try {
        const result = await api("settings", { method: "POST", body: { currency } });
        currentUser = result.user;
        showToast("Shop currency updated.");
        await loadView();
    } catch (error) {
        currencySelect.value = currentUser.currency;
        showToast(error.message);
    }
}

document.addEventListener("click", async (event) => {
    const viewButton = event.target.closest("[data-view]");
    if (viewButton) {
        activeView = viewButton.dataset.view;
        document.getElementById("sidebar").classList.remove("open");
        inventorySearch = "";
        loadView();
        return;
    }
    const authButton = event.target.closest("[data-auth-mode]");
    if (authButton) {
        setAuthMode(authButton.dataset.authMode);
        return;
    }
    const actionButtonElement = event.target.closest("[data-action]");
    if (!actionButtonElement) return;
    const action = actionButtonElement.dataset.action;
    if (["sale", "expense", "product", "edit_product", "restock", "adjust_stock", "void_sale", "void_expense"].includes(action)) {
        await openModal(action, actionButtonElement.dataset.productId || actionButtonElement.dataset.id || "");
    } else if (action === "close-modal") {
        closeModal();
    } else if (action === "add-sale-line") {
        const list = document.getElementById("sale-items");
        if (list) {
            list.insertAdjacentHTML("beforeend", saleLineHtml());
            updateSaleTotal();
        }
    } else if (action === "remove-sale-line") {
        const rows = activityForm.querySelectorAll(".sale-item-row");
        if (rows.length > 1) actionButtonElement.closest(".sale-item-row").remove();
        else actionButtonElement.closest(".sale-item-row").querySelector('[name="quantity"]').value = "1";
        updateSaleTotal();
    } else if (action === "export") {
        exportTransactions();
    } else if (action === "logout") {
        try {
            await api("logout", { method: "POST" });
            csrfToken = "";
            authMode = "login";
            await initialize();
        } catch (error) {
            showToast(error.message);
        }
    } else if (action === "help") {
        showToast("Use Overview for shop performance, Inventory for stock, and Transactions for your ledger.");
    } else if (action === "retry") {
        loadView();
    } else if (action === "archive-product") {
        const product = products.find((item) => Number(item.id) === Number(actionButtonElement.dataset.productId));
        if (!product || !window.confirm(`Archive ${product.name}? It will leave inventory but stay in historical reports.`)) return;
        try {
            await api("archive_product", { method: "POST", body: { id: Number(product.id) } });
            showToast("Product archived; past sales remain in reports.");
            await loadInventory();
        } catch (error) {
            showToast(error.message);
        }
    }
});

document.getElementById("mobile-menu").addEventListener("click", () => document.getElementById("sidebar").classList.toggle("open"));
document.getElementById("modal-close").addEventListener("click", closeModal);
modalBackdrop.addEventListener("click", (event) => { if (event.target === modalBackdrop) closeModal(); });
document.addEventListener("keydown", (event) => { if (event.key === "Escape" && !modalBackdrop.hidden) closeModal(); });
activityForm.addEventListener("submit", submitActivity);
activityForm.addEventListener("input", (event) => {
    if (event.target.matches(".sale-item-row input, #field-discount")) updateSaleTotal();
    if (event.target.id === "transaction-search") {
        transactionQuery = event.target.value;
        clearTimeout(transactionSearchTimer);
        transactionSearchTimer = setTimeout(() => loadTransactions(event.target.value), 180);
    }
    if (event.target.id === "inventory-search") {
        inventorySearch = event.target.value.toLowerCase().trim();
        const rows = products.filter((product) => `${product.name} ${product.category} ${product.sku || ""}`.toLowerCase().includes(inventorySearch));
        const tbody = document.getElementById("inventory-rows");
        if (tbody) tbody.innerHTML = inventoryRows(rows);
    }
});
activityForm.addEventListener("change", (event) => { if (event.target.matches(".sale-product-select")) updateSaleTotal(); });
pageContent.addEventListener("change", (event) => {
    if (event.target.id === "transaction-filter") loadTransactions(document.getElementById("transaction-search")?.value || "");
    if (event.target.id === "report-period") {
        reportPeriod = event.target.value;
        loadReports().catch((error) => showToast(error.message));
    }
});
pageContent.addEventListener("input", (event) => {
    if (event.target.id === "transaction-search") {
        transactionQuery = event.target.value;
        clearTimeout(transactionSearchTimer);
        transactionSearchTimer = setTimeout(() => loadTransactions(event.target.value), 180);
    }
    if (event.target.id === "inventory-search") {
        inventorySearch = event.target.value.toLowerCase().trim();
        const rows = products.filter((product) => `${product.name} ${product.category} ${product.sku || ""}`.toLowerCase().includes(inventorySearch));
        const tbody = document.getElementById("inventory-rows");
        if (tbody) tbody.innerHTML = inventoryRows(rows);
    }
});
currencySelect.addEventListener("change", () => updateCurrency(currencySelect.value));
window.addEventListener("resize", () => {
    const canvas = document.getElementById("money-chart");
    if (canvas && canvas.dataset.chart) renderMoneyChart(JSON.parse(canvas.dataset.chart));
});

function renderMoneyChart(chart) {
    const canvas = document.getElementById("money-chart");
    if (canvas && chart) canvas.dataset.chart = JSON.stringify(chart);
    drawMoneyChart(chart);
}

initialize();