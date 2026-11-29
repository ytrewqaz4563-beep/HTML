<?php
//Connecting to Mysql Database
$dbcon = new mysqli("localhost","root","","shop_system");

//Establishing the Database connection
if($dbcon->connect_error){
    die("Connection to Database failed.Error: ".$dbcon->connect_error);
}

//Receiving input from the fields
$username = $_POST["Username"];
$password =$_POST["Password"];

//Hashing the Password
$hashed_password = password_hash($password, PASSWORD_BCRYPT);

//Insert query
$sql = "INSERT INTO user(username, password) 
VALUES('$username', '$hashed_password')";

//Execute the query
try{
    $result = mysqli_query($dbcon, $sql);
    if ($result === TRUE){
        echo("Sign up successfully");
      header("Location: Shop.html");
        exit();
    }else{
        throw new Exception(mysqli_error($dbcon));
    }
}catch (Exception $error){
    die ("Registration failed.Error: ".$error->getMessage());
}
$dbcon->close();
?>