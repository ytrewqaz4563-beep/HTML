<?php
// 1. Start a secure session
session_start();

// 2. Database Connection Credentials
$host = 'localhost';
$db_name = 'shop_system';
$db_user = 'root';
$db_pass = '';

try {
    $pdo = new PDO("mysql:host=$host;dbname=$db_name;charset=utf8", $db_user, $db_pass);
    $pdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
} catch (PDOException $e) {
    die("Database connection failed: " . $e->getMessage());
}

// 3. Process the form when submitted
if ($_SERVER["REQUEST_METHOD"] == "POST") {
    $username = trim($_POST['Name']);
    $password = trim($_POST['Password']);

    if (!empty($username) && !empty($password)) {
        try {
            // 4. Search for the user by username
            $sql = "SELECT User_ID, Username, Password FROM user WHERE Username = :username";
            $stmt = $pdo->prepare($sql);
            $stmt->execute([':username' => $username]);

            // Fetch the user data record
            $user = $stmt->fetch(PDO::FETCH_ASSOC);

            if ($user) {
                // 5. Verify if the typed password matches the hashed database password
                if (password_verify($password, $user['Password'])) {

                    // 6. Login Successful! Save user data into Session variables
                    $_SESSION['user_id'] = $user['User_ID'];
                    $_SESSION['username'] = $user['Username'];

                    // 🔥 MABADILIKO: Tunamrudisha kwenye shop.html na ishara ya ushindi wetu
                    header("Location: shop.html?login=success&user=" . urlencode($user['Username']));
                    exit();

                } else {
                    // Password sio sahihi
                    header("Location: shop.html?error=wrong_password");
                    exit();
                }
            } else {
                // Akaunti haipo
                header("Location: shop.html?error=no_user");
                exit();
            }

        } catch (PDOException $e) {
            header("Location: shop.html?error=system_error");
            exit();
        }
    } else {
        header("Location: shop.html?error=empty_fields");
        exit();
    }
} else {
    header("Location: shop.html");
    exit();
}
?>