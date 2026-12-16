# ADR 1323 — Yerel tarayıcı provasının HTTPS bağlantısını TCP üzerinden aç

Durum: Kabul edildi

## Bağlam

HTTPS provasının başlatıcısı boş bir TCP portu seçiyor. [iPhone koşusunda](https://github.com/ersinkoc/WrongForm/actions/runs/49819743654/job/153498561313) Caddy aynı numaradaki UDP portuna HTTP/3 için bağlanamadı. Safari açılmadan önce HTTPS hazır olma denetimi doldu.

## Karar

Yerel tarayıcı provasının Caddy HTTPS dinleyicisinde HTTP/1.1 ve HTTP/2 protokollerini kullan. [Caddyfile protokol ayarları](https://caddyserver.com/docs/caddyfile/options#protocols)

## Sonuçlar

Prova, sertifika doğrulamasını ve güvenli köken gerektiren tarayıcı akışlarını TCP üzerinden yürütür. Dağıtımın Caddy yapılandırması bu kararın kapsamı dışındadır.
