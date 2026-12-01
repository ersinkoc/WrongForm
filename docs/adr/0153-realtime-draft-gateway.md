# 0153 — WebSocket taslak geçidi

Durum: Kabul edildi

## Bağlam

Taslak işlemleri ve makbuzları PostgreSQL'de atomik kaydedilir. Editörler bu akışı aynı sunucu adresinden canlı izler.

## Karar

- Node HTTP sunucusu yükseltmeyi kilit dosyasındaki MIT lisanslı `ws` ile işler. Mevcut Hono dinleyicisi ve aynı port kullanılır. Mesaj açma sınırı 1 MiB'dir ve sıkıştırma kapalıdır.
- Açılışta yapılandırılmış origin ve etkin kuruluşlu yönetim oturumu gerekir. Oturum her işlemde ve yayında doğrulanır. Kuruluş değişimi bağlantıyı kapatır. Taslak servisi izinleri ve RLS kapsamını her okumada ve yazmada uygular.
- `wf_form` bildirimi form kimliği ve revizyon taşır. Sunucu her bağlantının son teslim edilen revizyonundan PostgreSQL'de eksikleri okur. Dinleyici yeniden bağlanınca ve istemci ping gönderince tekrar eşitleme yapılır. Yavaş bağlantı kapanır. Geçmiş sığmazsa `resync` döner.
- İlk parça kalıcı taslak işlemlerini teslim eder. Presence güncellemelerine geçici olarak protokol hatası döner. Çok süreçli presence P2-T04b'nin kalan işidir.

## Sonuçlar

HTTP ve WebSocket aynı taslak servisini ve işlem kimliğini kullanır. Yeniden bağlanma committed veriyi okur.
