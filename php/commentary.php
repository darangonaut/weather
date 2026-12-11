<?php
// POST /api/commentary  {lang, w:{temp,feels,humidity,wind,code,isDay,parts:[ráno,obed,večer],days:[{max,min,code}×2]}}
// → {commentaries: {cynic|theory|coach|optimist: {text, outfit}}}
// Klient posiela len čísla a WMO kódy; popisy počasia a celý prompt skladá server.

declare(strict_types=1);
require __DIR__ . '/lib.php';

const CACHE_TTL = 45 * 60;
const GEMINI_PER_MINUTE = 20;

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
    fail(405, 'Použi POST');
}

// Volať smie len naša stránka. Bez tejto kontroly by hocijaká cudzia stránka
// mohla nechať prehliadače svojich návštevníkov míňať náš Gemini kredit.
// Lokálny dev server (bin/dev-router.php) beží na http://127.0.0.1:8791 — ten pustíme tiež.
$origin = $_SERVER['HTTP_ORIGIN'] ?? '';
$devOrigin = PHP_SAPI === 'cli-server' && $origin === 'http://' . ($_SERVER['HTTP_HOST'] ?? '');
if (($origin !== 'https://weather.markuska.cz' && !$devOrigin)
    || !str_starts_with(strtolower($_SERVER['CONTENT_TYPE'] ?? ''), 'application/json')) {
    fail(403, 'Nepovolený pôvod požiadavky');
}

$body = json_decode(file_get_contents('php://input') ?: '', true);
$w = is_array($body['w'] ?? null) ? $body['w'] : null;
$lang = in_array($body['lang'] ?? '', array_keys(LANG_NAMES), true) ? $body['lang'] : 'en';

if ($w === null || !is_numeric($w['temp'] ?? null) || !is_numeric($w['code'] ?? null)) {
    fail(400, 'Chýbajú dáta o počasí');
}

$key = gemini_key();
if (!$key) {
    fail(500, 'Chýba GEMINI_API_KEY');
}

$n = fn ($v) => is_numeric($v) ? (string) round((float) $v) : '?';
$parts = array_values(array_pad(is_array($w['parts'] ?? null) ? $w['parts'] : [], 3, null));
$days = array_values(array_pad(is_array($w['days'] ?? null) ? $w['days'] : [], 2, []));
$day = fn ($d) => is_array($d)
    ? weather_description((int) ($d['code'] ?? 3)) . ', ' . $n($d['min'] ?? null) . ' až ' . $n($d['max'] ?? null) . ' °C'
    : '?';

$now = weather_description((int) $w['code']) . ', ' . $n($w['temp']) . ' °C (pocitovo ' . $n($w['feels'] ?? null)
    . ' °C), vlhkosť ' . $n($w['humidity'] ?? null) . ' %, vietor ' . $n($w['wind'] ?? null) . ' km/h, '
    . (!empty($w['isDay']) ? 'je deň' : 'je noc');
$langName = LANG_NAMES[$lang];

$prompt = <<<PROMPT
    Napíš štyri krátke komentáre k dnešnému počasiu, každý z pohľadu inej postavy, a ku každému jednu radu, čo si obliecť.
    Ber do úvahy aj priebeh dňa a trend na ďalšie dva dni (ochladí sa, oteplí, začne pršať…).

    JAZYK VÝSTUPU: {$langName}. Píš prirodzene v tomto jazyku, nie ako preklad.

    POČASIE:
    - Teraz: {$now}.
    - Dnes ráno {$n($parts[0])} °C, na obed {$n($parts[1])} °C, večer {$n($parts[2])} °C.
    - Zajtra: {$day($days[0])}.
    - Pozajtra: {$day($days[1])}.

    POSTAVY:
    - cynic: {$GLOBALS['PERSONAS']['cynic']}
    - theory: {$GLOBALS['PERSONAS']['theory']}
    - coach: {$GLOBALS['PERSONAS']['coach']}
    - optimist: {$GLOBALS['PERSONAS']['optimist']}

    PRAVIDLÁ:
    - "text": vtipný komentár, 2 až 4 vety, konkrétne o tomto počasí (spomeň aspoň jedno číslo).
    - "outfit": jedna krátka veta, čo si obliecť, hlasom tej istej postavy.
    - Vráť len čistý JSON bez markdownu v tvare:
      {"cynic":{"text":"…","outfit":"…"},"theory":{"text":"…","outfit":"…"},"coach":{"text":"…","outfit":"…"},"optimist":{"text":"…","outfit":"…"}}
    PROMPT;

// Rovnaké počasie (zaokrúhlené čísla) → rovnaký prompt → odpoveď z cache.
$cacheDir = sys_get_temp_dir() . '/weather-commentary';
@mkdir($cacheDir, 0700);
$cacheFile = $cacheDir . '/' . md5($prompt) . '.json';
if (is_file($cacheFile) && filemtime($cacheFile) > time() - CACHE_TTL) {
    readfile($cacheFile);
    exit;
}

if (!gemini_budget($cacheDir)) {
    fail(429, 'Priveľa požiadaviek, skús o chvíľu');
}

// gemini-2.5-flash pri responseMimeType=json občas vracia 503 → holý request, JSON vystrihneme sami.
// Pri chybe skúsime ľahší model.
$err = null;
$commentaries = null;
// Spolu najviac 18 + 14 s, pod limitom poolu (request_terminate_timeout 35 s).
foreach (['gemini-2.5-flash' => 18, 'gemini-2.5-flash-lite' => 14] as $model => $timeout) {
    $resp = http_post_json(
        "https://generativelanguage.googleapis.com/v1beta/models/{$model}:generateContent",
        ['contents' => [['parts' => [['text' => $prompt]]]]],
        $err,
        $timeout,
        ['x-goog-api-key: ' . $key],
    );
    $commentaries = parse_commentaries($resp['candidates'][0]['content']['parts'][0]['text'] ?? '');
    if ($commentaries !== null) {
        break;
    }
    $err ??= 'AI vrátilo neplatný formát';
}

if ($commentaries === null) {
    error_log('weather commentary: ' . $err);
    fail(502, 'Komentár sa nepodarilo vytvoriť');
}

$json = json_encode(['commentaries' => $commentaries], JSON_UNESCAPED_UNICODE);
@file_put_contents($cacheFile, $json, LOCK_EX);
echo $json;

/**
 * Spoločný strop volaní Gemini za minútu pre celý server (súbor s počítadlom).
 * Ochrana pred tým, kto by endpoint volal v slučke.
 */
function gemini_budget(string $dir): bool
{
    $fh = @fopen($dir . '/budget', 'c+');
    if (!$fh) {
        return true;
    }
    flock($fh, LOCK_EX);
    [$minute, $count] = array_map('intval', explode(':', (string) stream_get_contents($fh)) + [0, 0]);
    $now = intdiv(time(), 60);
    if ($minute !== $now) {
        [$minute, $count] = [$now, 0];
    }
    $ok = $count < GEMINI_PER_MINUTE;
    if ($ok) {
        $count++;
        ftruncate($fh, 0);
        rewind($fh);
        fwrite($fh, "$minute:$count");
    }
    flock($fh, LOCK_UN);
    fclose($fh);
    return $ok;
}

/** Vytiahne JSON z odpovede modelu a overí, že má všetky 4 postavy s textom a outfitom. */
function parse_commentaries(string $text): ?array
{
    $start = strpos($text, '{');
    $end = strrpos($text, '}');
    if ($start === false || $end === false) {
        return null;
    }
    $data = json_decode(substr($text, $start, $end - $start + 1), true);
    $out = [];
    foreach (array_keys($GLOBALS['PERSONAS']) as $p) {
        $comment = trim((string) ($data[$p]['text'] ?? ''));
        $outfit = trim((string) ($data[$p]['outfit'] ?? ''));
        if ($comment === '' || $outfit === '') {
            return null;
        }
        $out[$p] = ['text' => $comment, 'outfit' => $outfit];
    }
    return $out;
}

function fail(int $code, string $msg): never
{
    http_response_code($code);
    echo json_encode(['error' => $msg], JSON_UNESCAPED_UNICODE);
    exit;
}
