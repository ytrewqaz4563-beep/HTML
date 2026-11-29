<?php
declare(strict_types=1);

const DSMS_CURRENCIES = ['KES', 'UGX', 'TZS', 'NGN', 'GHS', 'ZAR', 'USD'];
const DSMS_CATEGORIES = ['Stock', 'Supplies', 'Transport', 'Utilities', 'Rent', 'Wages', 'Fees', 'Other'];

$isSecure = isset($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off';
session_name('dsms_session');
session_set_cookie_params([
    'lifetime' => 0,
    'path' => '/',
    'secure' => $isSecure,
    'httponly' => true,
    'samesite' => 'Lax',
]);
session_start();
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store, private');
header('X-Content-Type-Options: nosniff');
header('Referrer-Policy: same-origin');

function respond(array $data, int $status = 200): never
{
    http_response_code($status);
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE);
    exit;
}

function database(): PDO
{
    static $pdo = null;
    if ($pdo instanceof PDO) {
        return $pdo;
    }

    $dataDirectory = getenv('DSMS_DATA_DIR') ?: dirname(__DIR__) . DIRECTORY_SEPARATOR . 'dsms-data';
    if (!is_dir($dataDirectory) && !mkdir($dataDirectory, 0770, true) && !is_dir($dataDirectory)) {
        throw new RuntimeException('Unable to create the private data directory.');
    }

    $pdo = new PDO('sqlite:' . $dataDirectory . DIRECTORY_SEPARATOR . 'dsms.sqlite', null, null, [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_EMULATE_PREPARES => false,
    ]);
    $pdo->exec('PRAGMA foreign_keys = ON');
    $pdo->exec('PRAGMA busy_timeout = 5000');
    $pdo->exec('PRAGMA journal_mode = WAL');
    $pdo->exec(<<<'SQL'
CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT NOT NULL COLLATE NOCASE UNIQUE,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS shops (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    owner_user_id INTEGER NOT NULL REFERENCES users(id),
    name TEXT NOT NULL,
    currency TEXT NOT NULL DEFAULT 'KES',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS shop_memberships (
    shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role TEXT NOT NULL DEFAULT 'owner' CHECK (role IN ('owner', 'manager', 'cashier')),
    PRIMARY KEY (shop_id, user_id)
);
CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
    sku TEXT,
    name TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'Other',
    unit TEXT NOT NULL DEFAULT 'pcs',
    cost_price INTEGER NOT NULL DEFAULT 0 CHECK (cost_price >= 0),
    selling_price INTEGER NOT NULL CHECK (selling_price >= 0),
    stock REAL NOT NULL DEFAULT 0 CHECK (stock >= 0),
    low_stock REAL NOT NULL DEFAULT 5 CHECK (low_stock >= 0),
    active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (shop_id, sku)
);
CREATE INDEX IF NOT EXISTS products_shop_active ON products(shop_id, active, name);
CREATE TABLE IF NOT EXISTS sales (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id),
    receipt_no TEXT NOT NULL,
    subtotal INTEGER NOT NULL,
    discount INTEGER NOT NULL DEFAULT 0,
    total INTEGER NOT NULL,
    payment_method TEXT NOT NULL DEFAULT 'cash',
    note TEXT NOT NULL DEFAULT '',
    voided_at TEXT,
    void_reason TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (shop_id, receipt_no)
);
CREATE INDEX IF NOT EXISTS sales_shop_date ON sales(shop_id, created_at);
CREATE TABLE IF NOT EXISTS sale_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sale_id INTEGER NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
    product_id INTEGER REFERENCES products(id),
    product_name TEXT NOT NULL,
    quantity REAL NOT NULL CHECK (quantity > 0),
    unit_price INTEGER NOT NULL,
    unit_cost INTEGER NOT NULL,
    line_total INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sale_items_sale ON sale_items(sale_id);
CREATE TABLE IF NOT EXISTS expenses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id),
    description TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'Other',
    amount INTEGER NOT NULL CHECK (amount > 0),
    payment_method TEXT NOT NULL DEFAULT 'cash',
    expense_date TEXT NOT NULL,
    source_type TEXT,
    source_id INTEGER,
    voided_at TEXT,
    void_reason TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS expenses_shop_date ON expenses(shop_id, expense_date);
CREATE TABLE IF NOT EXISTS stock_movements (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
    product_id INTEGER NOT NULL REFERENCES products(id),
    user_id INTEGER NOT NULL REFERENCES users(id),
    movement_type TEXT NOT NULL,
    quantity REAL NOT NULL,
    unit_cost INTEGER NOT NULL DEFAULT 0,
    reference_type TEXT,
    reference_id INTEGER,
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS movements_shop_date ON stock_movements(shop_id, created_at);
CREATE TABLE IF NOT EXISTS login_attempts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL COLLATE NOCASE,
    ip_hash TEXT NOT NULL,
    attempted_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS login_attempts_lookup ON login_attempts(email, ip_hash, attempted_at);
SQL);

    return $pdo;
}

function requestBody(): array
{
    $raw = file_get_contents('php://input');
    if ($raw === false || strlen($raw) > 1024 * 1024) {
        respond(['error' => 'Request is too large.'], 413);
    }
    $data = json_decode($raw, true);
    if (!is_array($data)) {
        respond(['error' => 'Send a valid JSON request.'], 400);
    }
    return $data;
}

function csrfToken(): string
{
    if (!isset($_SESSION['csrf'])) {
        $_SESSION['csrf'] = bin2hex(random_bytes(32));
    }
    return $_SESSION['csrf'];
}

function requireCsrf(): void
{
    $provided = $_SERVER['HTTP_X_CSRF_TOKEN'] ?? '';
    if (!is_string($provided) || !hash_equals(csrfToken(), $provided)) {
        respond(['error' => 'Your session expired. Refresh the page and try again.'], 419);
    }
}

function identity(): array
{
    $userId = filter_var($_SESSION['user_id'] ?? null, FILTER_VALIDATE_INT);
    $shopId = filter_var($_SESSION['shop_id'] ?? null, FILTER_VALIDATE_INT);
    if (!$userId || !$shopId) {
        respond(['error' => 'Please sign in to continue.'], 401);
    }
    return ['userId' => (int) $userId, 'shopId' => (int) $shopId];
}

function textValue(mixed $value, string $label, int $maxLength, bool $required = true): string
{
    if (!is_string($value) && !is_numeric($value)) {
        if ($required) {
            respond(['error' => $label . ' is required.'], 422);
        }
        return '';
    }
    $value = trim((string) $value);
    if (($required && $value === '') || mb_strlen($value) > $maxLength) {
        respond(['error' => $label . ' is required and must be ' . $maxLength . ' characters or fewer.'], 422);
    }
    return $value;
}

function integerValue(mixed $value, string $label, int $minimum = 0): int
{
    $parsed = filter_var($value, FILTER_VALIDATE_INT);
    if ($parsed === false || $parsed < $minimum) {
        respond(['error' => $label . ' must be a whole number of at least ' . $minimum . '.'], 422);
    }
    return $parsed;
}

function quantityValue(mixed $value, string $label, float $minimum = 0): float
{
    if (!is_numeric($value) || !is_finite((float) $value) || (float) $value < $minimum || (float) $value > 100000000) {
        respond(['error' => $label . ' must be a valid quantity.'], 422);
    }
    return round((float) $value, 3);
}

function nowIso(): string
{
    return gmdate('Y-m-d\TH:i:s\Z');
}

function dateValue(mixed $value, string $fallback): string
{
    if (!is_string($value) || $value === '') {
        return $fallback;
    }
    $date = DateTimeImmutable::createFromFormat('!Y-m-d', $value, new DateTimeZone('UTC'));
    if (!$date || $date->format('Y-m-d') !== $value) {
        respond(['error' => 'Enter a valid date.'], 422);
    }
    return $date->format('Y-m-d');
}

function logStockMovement(PDO $pdo, int $shopId, int $productId, int $userId, string $type, float $quantity, int $unitCost, ?string $referenceType, ?int $referenceId, string $note): void
{
    $statement = $pdo->prepare('INSERT INTO stock_movements (shop_id, product_id, user_id, movement_type, quantity, unit_cost, reference_type, reference_id, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    $statement->execute([$shopId, $productId, $userId, $type, $quantity, $unitCost, $referenceType, $referenceId, $note, nowIso()]);
}

function createLoginSession(array $user, array $shop): void
{
    session_regenerate_id(true);
    $_SESSION['user_id'] = (int) $user['id'];
    $_SESSION['shop_id'] = (int) $shop['id'];
    $_SESSION['csrf'] = bin2hex(random_bytes(32));
}

function currentUser(PDO $pdo): ?array
{
    if (empty($_SESSION['user_id']) || empty($_SESSION['shop_id'])) {
        return null;
    }
    $statement = $pdo->prepare('SELECT users.id, users.name, users.email, shops.id AS shop_id, shops.name AS shop_name, shops.currency, shop_memberships.role FROM users JOIN shop_memberships ON shop_memberships.user_id = users.id JOIN shops ON shops.id = shop_memberships.shop_id WHERE users.id = ? AND shops.id = ?');
    $statement->execute([(int) $_SESSION['user_id'], (int) $_SESSION['shop_id']]);
    $user = $statement->fetch();
    return $user ?: null;
}

function requireCategory(mixed $value): string
{
    $category = textValue($value, 'Category', 40);
    return in_array($category, DSMS_CATEGORIES, true) ? $category : 'Other';
}

function dashboardData(PDO $pdo, int $shopId): array
{
    $monthStart = gmdate('Y-m-01');
    $today = gmdate('Y-m-d');
    $monthEnd = gmdate('Y-m-t');
    $salesStatement = $pdo->prepare('SELECT COALESCE(SUM(total), 0) FROM sales WHERE shop_id = ? AND voided_at IS NULL AND date(created_at) BETWEEN ? AND ?');
    $salesStatement->execute([$shopId, $monthStart, $monthEnd]);
    $sales = (int) $salesStatement->fetchColumn();
    $costStatement = $pdo->prepare('SELECT COALESCE(SUM(si.quantity * si.unit_cost), 0) FROM sale_items si JOIN sales s ON s.id = si.sale_id WHERE s.shop_id = ? AND s.voided_at IS NULL AND date(s.created_at) BETWEEN ? AND ?');
    $costStatement->execute([$shopId, $monthStart, $monthEnd]);
    $costOfGoods = (int) round((float) $costStatement->fetchColumn());
    $expenseStatement = $pdo->prepare('SELECT COALESCE(SUM(amount), 0) FROM expenses WHERE shop_id = ? AND voided_at IS NULL AND expense_date BETWEEN ? AND ?');
    $expenseStatement->execute([$shopId, $monthStart, $monthEnd]);
    $expenses = (int) $expenseStatement->fetchColumn();
    $stockStatement = $pdo->prepare('SELECT COUNT(*) AS product_count, COALESCE(SUM(stock), 0) AS unit_count, COALESCE(SUM(stock * selling_price), 0) AS retail_value, COALESCE(SUM(CASE WHEN stock <= low_stock THEN 1 ELSE 0 END), 0) AS low_count FROM products WHERE shop_id = ? AND active = 1');
    $stockStatement->execute([$shopId]);
    $stock = $stockStatement->fetch();
    $lowStatement = $pdo->prepare('SELECT id, name, category, unit, stock, low_stock FROM products WHERE shop_id = ? AND active = 1 AND stock <= low_stock ORDER BY stock ASC, name LIMIT 6');
    $lowStatement->execute([$shopId]);
    $lowStock = $lowStatement->fetchAll();
    $recentStatement = $pdo->prepare("SELECT * FROM (
        SELECT 'sale' AS type, s.id, s.receipt_no AS label, 'Sales' AS category, s.total AS amount, s.created_at AS happened_at, s.voided_at, s.void_reason, NULL AS source_type
        FROM sales s WHERE s.shop_id = ?
        UNION ALL
        SELECT 'expense' AS type, e.id, e.description AS label, e.category, e.amount, e.expense_date || 'T12:00:00Z' AS happened_at, e.voided_at, e.void_reason, e.source_type
        FROM expenses e WHERE e.shop_id = ?
    ) ORDER BY happened_at DESC LIMIT 8");
    $recentStatement->execute([$shopId, $shopId]);
    $chartStart = gmdate('Y-m-d', strtotime('-6 days'));
    $chartSales = $pdo->prepare('SELECT date(created_at) AS day, COALESCE(SUM(total), 0) AS amount FROM sales WHERE shop_id = ? AND voided_at IS NULL AND date(created_at) >= ? GROUP BY date(created_at)');
    $chartSales->execute([$shopId, $chartStart]);
    $chartExpenses = $pdo->prepare('SELECT expense_date AS day, COALESCE(SUM(amount), 0) AS amount FROM expenses WHERE shop_id = ? AND voided_at IS NULL AND expense_date >= ? GROUP BY expense_date');
    $chartExpenses->execute([$shopId, $chartStart]);
    return [
        'period' => ['start' => $monthStart, 'end' => $monthEnd],
        'totals' => [
            'sales' => $sales,
            'costOfGoods' => $costOfGoods,
            'grossProfit' => $sales - $costOfGoods,
            'expenses' => $expenses,
            'netProfit' => $sales - $costOfGoods - $expenses,
            'productCount' => (int) $stock['product_count'],
            'unitCount' => round((float) $stock['unit_count'], 3),
            'retailValue' => (int) round((float) $stock['retail_value']),
            'lowStockCount' => (int) $stock['low_count'],
        ],
        'lowStock' => $lowStock,
        'recent' => $recentStatement->fetchAll(),
        'chart' => ['sales' => $chartSales->fetchAll(), 'expenses' => $chartExpenses->fetchAll()],
        'currency' => null,
        'today' => $today,
    ];
}

try {
    $pdo = database();
    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
    $action = isset($_GET['action']) && is_string($_GET['action']) ? $_GET['action'] : '';

    if ($method === 'GET' && $action === 'session') {
        $user = currentUser($pdo);
        respond(['user' => $user, 'csrf' => csrfToken()]);
    }

    if ($method === 'POST') {
        requireCsrf();
        $input = requestBody();

        if ($action === 'register') {
            $name = textValue($input['name'] ?? null, 'Name', 80);
            $shopName = textValue($input['shopName'] ?? null, 'Shop name', 80);
            $email = mb_strtolower(textValue($input['email'] ?? null, 'Email', 190));
            $password = $input['password'] ?? null;
            $currency = $input['currency'] ?? 'KES';
            if (!filter_var($email, FILTER_VALIDATE_EMAIL)) {
                respond(['error' => 'Enter a valid email address.'], 422);
            }
            if (!is_string($password) || strlen($password) < 8 || strlen($password) > 128) {
                respond(['error' => 'Your password must be between 8 and 128 characters.'], 422);
            }
            if (!is_string($currency) || !in_array($currency, DSMS_CURRENCIES, true)) {
                respond(['error' => 'Choose a supported currency.'], 422);
            }
            $pdo->beginTransaction();
            $statement = $pdo->prepare('INSERT INTO users (name, email, password_hash, created_at) VALUES (?, ?, ?, ?)');
            try {
                $statement->execute([$name, $email, password_hash($password, PASSWORD_DEFAULT), nowIso()]);
            } catch (PDOException $error) {
                $pdo->rollBack();
                if (str_contains(strtolower($error->getMessage()), 'unique')) {
                    respond(['error' => 'An account already exists for that email. Log in instead.'], 409);
                }
                throw $error;
            }
            $userId = (int) $pdo->lastInsertId();
            $statement = $pdo->prepare('INSERT INTO shops (owner_user_id, name, currency, created_at) VALUES (?, ?, ?, ?)');
            $statement->execute([$userId, $shopName, $currency, nowIso()]);
            $shopId = (int) $pdo->lastInsertId();
            $statement = $pdo->prepare('INSERT INTO shop_memberships (shop_id, user_id, role) VALUES (?, ?, ?)');
            $statement->execute([$shopId, $userId, 'owner']);
            $pdo->commit();
            createLoginSession(['id' => $userId], ['id' => $shopId]);
            respond(['user' => currentUser($pdo), 'csrf' => csrfToken()], 201);
        }

        if ($action === 'login') {
            $email = mb_strtolower(textValue($input['email'] ?? null, 'Email', 190));
            $password = $input['password'] ?? '';
            if (!filter_var($email, FILTER_VALIDATE_EMAIL) || !is_string($password)) {
                respond(['error' => 'Email or password is incorrect.'], 401);
            }
            $ipHash = hash('sha256', (string) ($_SERVER['REMOTE_ADDR'] ?? 'unknown'));
            $pdo->prepare("DELETE FROM login_attempts WHERE attempted_at < datetime('now', '-1 day')")->execute();
            $attempts = $pdo->prepare("SELECT COUNT(*) FROM login_attempts WHERE email = ? AND ip_hash = ? AND attempted_at >= datetime('now', '-15 minutes')");
            $attempts->execute([$email, $ipHash]);
            if ((int) $attempts->fetchColumn() >= 10) {
                respond(['error' => 'Too many attempts. Wait a few minutes and try again.'], 429);
            }
            $pdo->prepare('INSERT INTO login_attempts (email, ip_hash, attempted_at) VALUES (?, ?, ?)')->execute([$email, $ipHash, nowIso()]);
            $statement = $pdo->prepare('SELECT id, name, email, password_hash FROM users WHERE email = ?');
            $statement->execute([$email]);
            $user = $statement->fetch();
            if (!$user || !password_verify($password, $user['password_hash'])) {
                respond(['error' => 'Email or password is incorrect.'], 401);
            }
            $shopStatement = $pdo->prepare('SELECT shops.* FROM shops JOIN shop_memberships ON shop_memberships.shop_id = shops.id WHERE shop_memberships.user_id = ? ORDER BY shops.id LIMIT 1');
            $shopStatement->execute([(int) $user['id']]);
            $shop = $shopStatement->fetch();
            if (!$shop) {
                respond(['error' => 'This account has no shop workspace. Contact support.'], 403);
            }
            $pdo->prepare('DELETE FROM login_attempts WHERE email = ? AND ip_hash = ?')->execute([$email, $ipHash]);
            createLoginSession($user, $shop);
            respond(['user' => currentUser($pdo), 'csrf' => csrfToken()]);
        }

        if ($action === 'logout') {
            $_SESSION = [];
            if (ini_get('session.use_cookies')) {
                $params = session_get_cookie_params();
                setcookie(session_name(), '', time() - 42000, $params['path'], $params['domain'], $params['secure'], $params['httponly']);
            }
            session_destroy();
            respond(['ok' => true]);
        }

        $identity = identity();
        $shopId = $identity['shopId'];
        $userId = $identity['userId'];

        if ($action === 'settings') {
            $currency = $input['currency'] ?? '';
            if (!is_string($currency) || !in_array($currency, DSMS_CURRENCIES, true)) {
                respond(['error' => 'Choose a supported currency.'], 422);
            }
            $pdo->prepare('UPDATE shops SET currency = ? WHERE id = ? AND owner_user_id = ?')->execute([$currency, $shopId, $userId]);
            respond(['ok' => true, 'user' => currentUser($pdo)]);
        }

        if ($action === 'archive_product') {
            $productId = integerValue($input['id'] ?? null, 'Product', 1);
            $statement = $pdo->prepare('UPDATE products SET active = 0, updated_at = ? WHERE id = ? AND shop_id = ? AND active = 1');
            $statement->execute([nowIso(), $productId, $shopId]);
            if ($statement->rowCount() === 0) {
                respond(['error' => 'Product not found or already archived.'], 404);
            }
            respond(['ok' => true]);
        }

        if ($action === 'product') {
            $name = textValue($input['name'] ?? null, 'Product name', 120);
            $sku = textValue($input['sku'] ?? '', 'SKU', 50, false);
            $category = requireCategory($input['category'] ?? 'Other');
            $unit = textValue($input['unit'] ?? 'pcs', 'Unit', 20);
            $cost = integerValue($input['costPrice'] ?? null, 'Cost price');
            $price = integerValue($input['sellingPrice'] ?? null, 'Selling price');
            $stock = quantityValue($input['stock'] ?? null, 'Opening stock');
            $lowStock = quantityValue($input['lowStock'] ?? 5, 'Low-stock alert');
            $pdo->beginTransaction();
            $statement = $pdo->prepare('INSERT INTO products (shop_id, sku, name, category, unit, cost_price, selling_price, stock, low_stock, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
            try {
                $statement->execute([$shopId, $sku === '' ? null : $sku, $name, $category, $unit, $cost, $price, $stock, $lowStock, nowIso(), nowIso()]);
            } catch (PDOException $error) {
                $pdo->rollBack();
                if (str_contains(strtolower($error->getMessage()), 'unique')) {
                    respond(['error' => 'That SKU is already in use in this shop.'], 409);
                }
                throw $error;
            }
            $productId = (int) $pdo->lastInsertId();
            if ($stock > 0) {
                logStockMovement($pdo, $shopId, $productId, $userId, 'opening', $stock, $cost, null, null, 'Opening stock');
            }
            $pdo->commit();
            respond(['ok' => true, 'id' => $productId], 201);
        }

        if ($action === 'product_update') {
            $productId = integerValue($input['id'] ?? null, 'Product', 1);
            $name = textValue($input['name'] ?? null, 'Product name', 120);
            $sku = textValue($input['sku'] ?? '', 'SKU', 50, false);
            $category = requireCategory($input['category'] ?? 'Other');
            $unit = textValue($input['unit'] ?? 'pcs', 'Unit', 20);
            $cost = integerValue($input['costPrice'] ?? null, 'Cost price');
            $price = integerValue($input['sellingPrice'] ?? null, 'Selling price');
            $lowStock = quantityValue($input['lowStock'] ?? 5, 'Low-stock alert');
            $statement = $pdo->prepare('UPDATE products SET sku = ?, name = ?, category = ?, unit = ?, cost_price = ?, selling_price = ?, low_stock = ?, updated_at = ? WHERE id = ? AND shop_id = ? AND active = 1');
            try {
                $statement->execute([$sku === '' ? null : $sku, $name, $category, $unit, $cost, $price, $lowStock, nowIso(), $productId, $shopId]);
            } catch (PDOException $error) {
                if (str_contains(strtolower($error->getMessage()), 'unique')) {
                    respond(['error' => 'That SKU is already in use in this shop.'], 409);
                }
                throw $error;
            }
            if ($statement->rowCount() === 0) {
                $exists = $pdo->prepare('SELECT 1 FROM products WHERE id = ? AND shop_id = ? AND active = 1');
                $exists->execute([$productId, $shopId]);
                if (!$exists->fetchColumn()) {
                    respond(['error' => 'Product not found.'], 404);
                }
            }
            respond(['ok' => true]);
        }

        if ($action === 'restock') {
            $productId = integerValue($input['productId'] ?? null, 'Product', 1);
            $quantity = quantityValue($input['quantity'] ?? null, 'Quantity', 0.001);
            $unitCost = integerValue($input['unitCost'] ?? null, 'Unit cost');
            $paymentMethod = textValue($input['paymentMethod'] ?? 'cash', 'Payment method', 30);
            $note = textValue($input['note'] ?? '', 'Note', 200, false);
            $statement = $pdo->prepare('SELECT id, name FROM products WHERE id = ? AND shop_id = ? AND active = 1');
            $statement->execute([$productId, $shopId]);
            $product = $statement->fetch();
            if (!$product) {
                respond(['error' => 'Product not found.'], 404);
            }
            $amount = (int) round($quantity * $unitCost);
            if ($amount < 1) {
                respond(['error' => 'Restock cost must be greater than zero.'], 422);
            }
            $pdo->beginTransaction();
            $pdo->prepare('UPDATE products SET stock = stock + ?, updated_at = ? WHERE id = ? AND shop_id = ?')->execute([$quantity, nowIso(), $productId, $shopId]);
            $expenseDescription = 'Stock purchase · ' . $product['name'];
            $pdo->prepare('INSERT INTO expenses (shop_id, user_id, description, category, amount, payment_method, expense_date, source_type, source_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')->execute([$shopId, $userId, $expenseDescription, 'Stock', $amount, $paymentMethod, gmdate('Y-m-d'), 'restock', $productId, nowIso()]);
            $expenseId = (int) $pdo->lastInsertId();
            logStockMovement($pdo, $shopId, $productId, $userId, 'restock', $quantity, $unitCost, 'expense', $expenseId, $note);
            $pdo->commit();
            respond(['ok' => true, 'expenseId' => $expenseId], 201);
        }

        if ($action === 'adjust_stock') {
            $productId = integerValue($input['productId'] ?? null, 'Product', 1);
            $newStock = quantityValue($input['stock'] ?? null, 'Stock');
            $note = textValue($input['note'] ?? null, 'Reason', 200);
            $pdo->beginTransaction();
            $statement = $pdo->prepare('SELECT id, stock, cost_price FROM products WHERE id = ? AND shop_id = ? AND active = 1');
            $statement->execute([$productId, $shopId]);
            $product = $statement->fetch();
            if (!$product) {
                $pdo->rollBack();
                respond(['error' => 'Product not found.'], 404);
            }
            $change = round($newStock - (float) $product['stock'], 3);
            $pdo->prepare('UPDATE products SET stock = ?, updated_at = ? WHERE id = ? AND shop_id = ?')->execute([$newStock, nowIso(), $productId, $shopId]);
            if ($change !== 0.0) {
                logStockMovement($pdo, $shopId, $productId, $userId, 'adjustment', $change, (int) $product['cost_price'], null, null, $note);
            }
            $pdo->commit();
            respond(['ok' => true, 'change' => $change]);
        }

        if ($action === 'sale') {
            $items = $input['items'] ?? null;
            if (!is_array($items) || count($items) < 1 || count($items) > 50) {
                respond(['error' => 'Add at least one product to the sale.'], 422);
            }
            $discount = integerValue($input['discount'] ?? 0, 'Discount');
            $paymentMethod = textValue($input['paymentMethod'] ?? 'cash', 'Payment method', 30);
            $note = textValue($input['note'] ?? '', 'Note', 200, false);
            $requested = [];
            foreach ($items as $item) {
                if (!is_array($item)) {
                    respond(['error' => 'Sale items are invalid.'], 422);
                }
                $id = integerValue($item['productId'] ?? null, 'Product', 1);
                $quantity = quantityValue($item['quantity'] ?? null, 'Quantity', 0.001);
                $requested[$id] = ($requested[$id] ?? 0) + $quantity;
            }

            $pdo->beginTransaction();
            $products = [];
            $subtotal = 0;
            foreach ($requested as $productId => $quantity) {
                $statement = $pdo->prepare('SELECT id, name, selling_price, cost_price, stock FROM products WHERE id = ? AND shop_id = ? AND active = 1');
                $statement->execute([$productId, $shopId]);
                $product = $statement->fetch();
                if (!$product) {
                    $pdo->rollBack();
                    respond(['error' => 'A selected product is no longer available.'], 422);
                }
                if ((float) $product['stock'] + 0.0001 < $quantity) {
                    $pdo->rollBack();
                    respond(['error' => 'Not enough stock for ' . $product['name'] . '. Only ' . $product['stock'] . ' ' . $productId . ' available.'], 422);
                }
                $product['quantity'] = $quantity;
                $product['line_total'] = (int) round((float) $product['selling_price'] * $quantity);
                $subtotal += $product['line_total'];
                $products[] = $product;
            }
            if ($discount > $subtotal) {
                $pdo->rollBack();
                respond(['error' => 'Discount cannot be greater than the sale subtotal.'], 422);
            }
            $receiptNo = 'DS-' . gmdate('ymd') . '-' . strtoupper(bin2hex(random_bytes(3)));
            $pdo->prepare('INSERT INTO sales (shop_id, user_id, receipt_no, subtotal, discount, total, payment_method, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')->execute([$shopId, $userId, $receiptNo, $subtotal, $discount, $subtotal - $discount, $paymentMethod, $note, nowIso()]);
            $saleId = (int) $pdo->lastInsertId();
            foreach ($products as $product) {
                $pdo->prepare('INSERT INTO sale_items (sale_id, product_id, product_name, quantity, unit_price, unit_cost, line_total) VALUES (?, ?, ?, ?, ?, ?, ?)')->execute([$saleId, $product['id'], $product['name'], $product['quantity'], $product['selling_price'], $product['cost_price'], $product['line_total']]);
                $pdo->prepare('UPDATE products SET stock = stock - ?, updated_at = ? WHERE id = ? AND shop_id = ?')->execute([$product['quantity'], nowIso(), $product['id'], $shopId]);
                logStockMovement($pdo, $shopId, (int) $product['id'], $userId, 'sale', -(float) $product['quantity'], (int) $product['cost_price'], 'sale', $saleId, 'Sale ' . $receiptNo);
            }
            $pdo->commit();
            respond(['ok' => true, 'id' => $saleId, 'receiptNo' => $receiptNo, 'subtotal' => $subtotal, 'discount' => $discount, 'total' => $subtotal - $discount], 201);
        }

        if ($action === 'expense') {
            $description = textValue($input['description'] ?? null, 'Description', 160);
            $category = requireCategory($input['category'] ?? 'Other');
            if ($category === 'Stock') {
                respond(['error' => 'Use Restock in Inventory to record stock purchases.'], 422);
            }
            $amount = integerValue($input['amount'] ?? null, 'Amount', 1);
            $paymentMethod = textValue($input['paymentMethod'] ?? 'cash', 'Payment method', 30);
            $expenseDate = dateValue($input['date'] ?? '', gmdate('Y-m-d'));
            $statement = $pdo->prepare('INSERT INTO expenses (shop_id, user_id, description, category, amount, payment_method, expense_date, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
            $statement->execute([$shopId, $userId, $description, $category, $amount, $paymentMethod, $expenseDate, nowIso()]);
            respond(['ok' => true, 'id' => (int) $pdo->lastInsertId()], 201);
        }

        if ($action === 'void_sale') {
            $saleId = integerValue($input['id'] ?? null, 'Sale', 1);
            $reason = textValue($input['reason'] ?? null, 'Reason', 200);
            $pdo->beginTransaction();
            $statement = $pdo->prepare('SELECT id, receipt_no, voided_at FROM sales WHERE id = ? AND shop_id = ?');
            $statement->execute([$saleId, $shopId]);
            $sale = $statement->fetch();
            if (!$sale || $sale['voided_at']) {
                $pdo->rollBack();
                respond(['error' => 'Sale not found or already voided.'], 404);
            }
            $itemsStatement = $pdo->prepare('SELECT product_id, quantity, unit_cost FROM sale_items WHERE sale_id = ?');
            $itemsStatement->execute([$saleId]);
            foreach ($itemsStatement->fetchAll() as $item) {
                if ($item['product_id'] !== null) {
                    $pdo->prepare('UPDATE products SET stock = stock + ?, updated_at = ? WHERE id = ? AND shop_id = ?')->execute([$item['quantity'], nowIso(), $item['product_id'], $shopId]);
                    logStockMovement($pdo, $shopId, (int) $item['product_id'], $userId, 'sale_void', (float) $item['quantity'], (int) $item['unit_cost'], 'sale', $saleId, $reason);
                }
            }
            $pdo->prepare('UPDATE sales SET voided_at = ?, void_reason = ? WHERE id = ? AND shop_id = ?')->execute([nowIso(), $reason, $saleId, $shopId]);
            $pdo->commit();
            respond(['ok' => true]);
        }

        if ($action === 'void_expense') {
            $expenseId = integerValue($input['id'] ?? null, 'Expense', 1);
            $reason = textValue($input['reason'] ?? null, 'Reason', 200);
            $statement = $pdo->prepare('UPDATE expenses SET voided_at = ?, void_reason = ? WHERE id = ? AND shop_id = ? AND voided_at IS NULL AND source_type IS NULL');
            $statement->execute([nowIso(), $reason, $expenseId, $shopId]);
            if ($statement->rowCount() === 0) {
                respond(['error' => 'Expense not found, already voided, or linked to an inventory restock.'], 404);
            }
            respond(['ok' => true]);
        }

        respond(['error' => 'Unknown action.'], 404);
    }

    if ($method === 'GET') {
        $identity = identity();
        $shopId = $identity['shopId'];

        if ($action === 'dashboard') {
            $user = currentUser($pdo);
            $data = dashboardData($pdo, $shopId);
            $data['currency'] = $user['currency'];
            respond($data);
        }

        if ($action === 'products') {
            $statement = $pdo->prepare('SELECT p.*, COALESCE((SELECT SUM(si.quantity) FROM sale_items si JOIN sales s ON s.id = si.sale_id WHERE si.product_id = p.id AND s.voided_at IS NULL), 0) AS units_sold FROM products p WHERE p.shop_id = ? AND p.active = 1 ORDER BY p.name');
            $statement->execute([$shopId]);
            respond(['products' => $statement->fetchAll(), 'currency' => currentUser($pdo)['currency']]);
        }

        if ($action === 'transactions') {
            $type = $_GET['type'] ?? 'all';
            $search = isset($_GET['search']) ? trim((string) $_GET['search']) : '';
            if (!in_array($type, ['all', 'sale', 'expense'], true)) {
                respond(['error' => 'Invalid transaction filter.'], 422);
            }
            $whereType = $type === 'all' ? '' : ' WHERE type = :type';
            $sql = "SELECT * FROM (
                SELECT 'sale' AS type, s.id, s.receipt_no AS label, 'Sales' AS category, s.total AS amount, s.payment_method, s.created_at AS happened_at, s.voided_at, s.void_reason, s.note, NULL AS source_type
                FROM sales s WHERE s.shop_id = :sale_shop
                UNION ALL
                SELECT 'expense' AS type, e.id, e.description AS label, e.category, e.amount, e.payment_method, e.expense_date || 'T12:00:00Z' AS happened_at, e.voided_at, e.void_reason, '' AS note, e.source_type
                FROM expenses e WHERE e.shop_id = :expense_shop
            )" . $whereType . ' ORDER BY happened_at DESC LIMIT 1000';
            $statement = $pdo->prepare($sql);
            $statement->bindValue(':sale_shop', $shopId, PDO::PARAM_INT);
            $statement->bindValue(':expense_shop', $shopId, PDO::PARAM_INT);
            if ($type !== 'all') {
                $statement->bindValue(':type', $type, PDO::PARAM_STR);
            }
            $statement->execute();
            $transactions = $statement->fetchAll();
            if ($search !== '') {
                $needle = mb_strtolower($search);
                $transactions = array_values(array_filter($transactions, static fn (array $row): bool => str_contains(mb_strtolower($row['label'] . ' ' . $row['category'] . ' ' . $row['payment_method']), $needle)));
            }
            respond(['transactions' => $transactions, 'currency' => currentUser($pdo)['currency']]);
        }

        if ($action === 'reports') {
            $period = $_GET['period'] ?? 'month';
            $allowed = ['month', 'last_month', 'year'];
            if (!in_array($period, $allowed, true)) {
                respond(['error' => 'Invalid reporting period.'], 422);
            }
            if ($period === 'last_month') {
                $start = gmdate('Y-m-01', strtotime('first day of last month'));
                $end = gmdate('Y-m-t', strtotime('last month'));
            } elseif ($period === 'year') {
                $start = gmdate('Y-01-01');
                $end = gmdate('Y-12-31');
            } else {
                $start = gmdate('Y-m-01');
                $end = gmdate('Y-m-t');
            }
            $summary = $pdo->prepare('SELECT COALESCE(SUM(s.total), 0) AS sales, COALESCE((SELECT SUM(si.quantity * si.unit_cost) FROM sale_items si JOIN sales s2 ON s2.id = si.sale_id WHERE s2.shop_id = ? AND s2.voided_at IS NULL AND date(s2.created_at) BETWEEN ? AND ?), 0) AS cost_of_goods FROM sales s WHERE s.shop_id = ? AND s.voided_at IS NULL AND date(s.created_at) BETWEEN ? AND ?');
            $summary->execute([$shopId, $start, $end, $shopId, $start, $end]);
            $totals = $summary->fetch();
            $expenses = $pdo->prepare('SELECT COALESCE(SUM(amount), 0) FROM expenses WHERE shop_id = ? AND voided_at IS NULL AND expense_date BETWEEN ? AND ?');
            $expenses->execute([$shopId, $start, $end]);
            $totals['expenses'] = (int) $expenses->fetchColumn();
            $totals['sales'] = (int) $totals['sales'];
            $totals['costOfGoods'] = (int) round((float) $totals['cost_of_goods']);
            $totals['grossProfit'] = $totals['sales'] - $totals['costOfGoods'];
            $totals['netProfit'] = $totals['grossProfit'] - $totals['expenses'];
            unset($totals['cost_of_goods']);
            $categories = $pdo->prepare('SELECT category, SUM(amount) AS amount FROM expenses WHERE shop_id = ? AND voided_at IS NULL AND expense_date BETWEEN ? AND ? GROUP BY category ORDER BY amount DESC');
            $categories->execute([$shopId, $start, $end]);
            $bestSellers = $pdo->prepare('SELECT si.product_name AS name, SUM(si.quantity) AS quantity, SUM(si.line_total) AS revenue FROM sale_items si JOIN sales s ON s.id = si.sale_id WHERE s.shop_id = ? AND s.voided_at IS NULL AND date(s.created_at) BETWEEN ? AND ? GROUP BY si.product_id, si.product_name ORDER BY quantity DESC LIMIT 10');
            $bestSellers->execute([$shopId, $start, $end]);
            respond(['period' => $period, 'start' => $start, 'end' => $end, 'currency' => currentUser($pdo)['currency'], 'totals' => $totals, 'expenseCategories' => $categories->fetchAll(), 'bestSellers' => $bestSellers->fetchAll()]);
        }

        respond(['error' => 'Unknown action.'], 404);
    }

    respond(['error' => 'Method not allowed.'], 405);
} catch (Throwable $error) {
    if (isset($pdo) && $pdo instanceof PDO && $pdo->inTransaction()) {
        $pdo->rollBack();
    }
    error_log('DSMS API error: ' . $error->getMessage());
    respond(['error' => 'Something went wrong while processing that request. Check the server log and try again.'], 500);
}