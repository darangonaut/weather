<?php
// Lokálny vývoj: cd web && php -S 127.0.0.1:8791 ../bin/dev-router.php
$path = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH);
if ($path === '/api/commentary') {
    require __DIR__ . '/../php/commentary.php';
    return true;
}
if ($path !== '/' && is_file(__DIR__ . '/../web' . $path)) {
    return false;
}
readfile(__DIR__ . '/../web/index.html');
