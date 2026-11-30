# 0077 — Hello örnek eklentisinin katkıları

Durum: Kabul edildi

## Bağlam

`example-hello`, public SDK'nın dört ortamındaki kayıtları gösterir. Sunucu girişinde hook, event ve HTTP izinleri de örneklenir.

## Karar

`hello` alanı tek satır metin alır. Runtime alanı render eder, builder palete ekler ve print metni gösterir. `hello.greet(name)` İngilizce selamlama üretir ve metin dışı girdiye `null` döner. `GET /api/v1/plugins/example-hello/hello` sabit bir JSON selamlaması döner. `form.beforePublish` değişiklik yapmaz. `tenant.created` aboneliği yalnız sabit bir debug mesajı yazar.

## Sonuçlar

Örnek platform güven seviyesini ve açık hook, event ve HTTP izinlerini kullanır. Rota ve abone tenant verisini okumaz, döndürmez veya loglamaz. Dört giriş aynı CLI ile paketlenir.
