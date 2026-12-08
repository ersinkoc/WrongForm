# ADR 0967 — API podu dönmeden önce HTTP bağlantılarını boşalt

Durum: Kabul edildi

## Bağlam

Kind üzerinde ilk yük provasında eski podlar kapanırken 376 isteğin ikisi taşıma hatası aldı. Hizmetin yeni uçları hazır olsa bile istemci eski podun HTTP bağlantısını yeniden kullanabiliyordu.

## Karar

Helm API `preStop` kancası sürece `SIGUSR2` gönderir ve sekiz saniye bekler. Bu sürede dinleyici istekleri işler ve yanıtı `Connection: close` ile kapatır. Kubernetes uç değişikliğini yaydıktan sonra `SIGTERM` ile olağan kapanış yürür. Olağan kapanış hâlen etkin yanıtları bitirmek için var olan süreyi kullanır.

## Sonuçlar

İstemci, eski pod kapanmadan önce yeni bir bağlantı kurabilir. Eski imajlarla kullanılan chart kancası devre dışı bırakılabilir.
