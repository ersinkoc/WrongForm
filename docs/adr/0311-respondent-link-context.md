# ADR 0311 — Dolduranın bağlantı değerlerini sabitle

Durum: Kabul edildi

## Bağlam

Yayınlanmış bir alan `$link.prefill` veya `$link.url` değerini kullanabilir. Aynı alanın tarayıcı ve gönderim denetiminde aynı bağlamla çalışması gerekir.

## Karar

Oturum bağlantının düzenleyici tarafından verilen prefill sözlüğünü ve izinli URL sözlüğünü ayrı `link_context` alanında saklar. URL değeri yalnız yayınlanmış bir gizli URL alanının parametresine veya bağlantının önceden doldurduğu bir form anahtarına yazılır. Kilitlenen alan ve URL parametresi değişmez. Formun bildirdiği başlangıç değerleri ve kilitli anahtarlar ayrıca döner.

Bağlantı bağlamı oturum boyunca sabittir. Eski oturum kendi kayıtlı prefill değerlerinden yükseltilir. Oturum kaydına yazılmamış URL değeri yeni sürümden türetilmez.

## Sonuçlar

Devam, alan hesaplaması ve sunucu doğrulaması aynı bağlantı bağlamını okuyabilir. Şema dışı URL girdileri kayda alınmaz.
