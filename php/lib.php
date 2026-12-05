<?php
// Spoločné veci pre /api/commentary.

declare(strict_types=1);

const LANG_NAMES = [
    'sk' => 'slovenčina',
    'cs' => 'čeština',
    'en' => 'angličtina',
    'de' => 'nemčina',
    'es' => 'španielčina',
    'fr' => 'francúzština',
];

$PERSONAS = [
    'cynic' => 'Extrémne sarkastický cynik. Drsný, vtipne urážlivý, nič ho neteší, počasie berie ako osobnú urážku.',
    'theory' => 'Paranoidný konšpiračný teoretik. Za každým mrakom vidí HAARP, chemtrails a tajné vládne pokusy.',
    'coach' => 'Agresívny fitness tréner. Žiadne výhovorky, krátke vety, motivácia krikom, každé počasie je tréning.',
    'optimist' => 'Neznesiteľne pozitívny optimista. V každom počasí vidí dar a príležitosť, až to bolí.',
];

/** POST JSON → dekódovaná JSON odpoveď. $err naplní chybovú hlášku. */
function http_post_json(string $url, array $payload, ?string &$err = null, int $timeout = 18, array $headers = []): ?array
{
    $ch = curl_init($url);
    curl_setopt_array($ch, [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT => $timeout,
        CURLOPT_CONNECTTIMEOUT => 5,
        CURLOPT_POST => true,
        CURLOPT_POSTFIELDS => json_encode($payload, JSON_UNESCAPED_UNICODE),
        CURLOPT_HTTPHEADER => ['Content-Type: application/json', ...$headers],
    ]);
    $body = curl_exec($ch);
    $code = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
    if ($body === false) {
        $err = 'Network error';
        return null;
    }
    $data = json_decode($body, true);
    if ($code < 200 || $code >= 300) {
        $err = is_array($data) ? ($data['error']['message'] ?? "HTTP $code") : "HTTP $code";
        return null;
    }
    return is_array($data) ? $data : null;
}

/** GEMINI_API_KEY z env premennej alebo z /etc/weather/env. */
function gemini_key(): ?string
{
    $k = getenv('GEMINI_API_KEY');
    if ($k) {
        return $k;
    }
    foreach (@file('/etc/weather/env', FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) ?: [] as $line) {
        if (str_starts_with($line, 'GEMINI_API_KEY=')) {
            return substr($line, strlen('GEMINI_API_KEY='));
        }
    }
    return null;
}

/** Slovenský popis WMO kódu pre prompt (model píše v cieľovom jazyku sám). */
function weather_description(int $code): string
{
    return match (true) {
        $code === 0 => 'jasno',
        $code === 1 => 'prevažne jasno',
        $code === 2 => 'polooblačno',
        $code === 3 => 'zamračené',
        $code === 45, $code === 48 => 'hmla',
        $code >= 51 && $code <= 55 => 'mrholenie',
        in_array($code, [56, 57, 66, 67], true) => 'mrznúci dážď',
        $code === 61 => 'slabý dážď',
        $code === 63 => 'dážď',
        $code === 65 => 'silný dážď',
        $code === 71 => 'slabé sneženie',
        $code === 73, $code === 77 => 'sneženie',
        $code === 75 => 'husté sneženie',
        $code >= 80 && $code <= 82 => 'prehánky',
        $code === 85, $code === 86 => 'snehové prehánky',
        $code === 95 => 'búrka',
        $code === 96, $code === 99 => 'búrka s krupobitím',
        default => 'zamračené',
    };
}
