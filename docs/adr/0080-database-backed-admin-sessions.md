# 0080 — Postgres tabanlı yönetim oturumları

Durum: Kabul edildi

## Bağlam

Kimlik sağlayıcıları aynı yönetim oturumu biçimini kullanır. HTTP adaptörü, doğrulanmış oturumdan beklenen CSRF değerini ve tenant izinlerini alır.

## Karar

Doğrulanmış kullanıcı için 32 bayt rastgele token üretilir. `core.sessions` yalnız SHA-256 özetini saklar. `wf_csrf`, kurulum anahtarından ayrı amaçla türetilen anahtarla oturum token'ına bağlanır. Oturum ve CSRF cookie'leri `Secure`, `SameSite=Lax` ve `Path=/` kullanır. `wf_session` ayrıca `HttpOnly` kullanır.

Oturum kontrolü Postgres'te satırı kilitledikten sonra DB saatini kullanır ve aktif kullanıcıyı doğrular. Normal oturumun son kullanma süresi kayar. MFA bekleyen oturumun ilk süresi korunur ve genel HTTP kimliği üretilmez. İlk oturumun tenant'ı `null` olur. Tenant seçimi üyelik akışına bağlıdır.

## Sonuçlar

İptal ve süre sonu eşzamanlı isteklerde oturumu tekrar etkinleştirmez. Süreyi ve kimlik doğrulama durumunu sunucu belirler. Ham token ve CSRF değeri veritabanına yazılmaz.
