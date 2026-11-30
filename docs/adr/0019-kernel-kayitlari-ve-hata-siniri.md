# 0019 — Kernel kayıtları ve hata sınırı

Durum: Kabul edildi

## Bağlam

Katkı adları eklentiye göre ayrılır. Tenant görünümü etkin eklentilere bağlıdır. Kernel içindeki hata nedenleri HTTP istemcisine açılmamalıdır.

## Karar

Registry, tenant etkinleştirme çözümleyicisini kernel örneğinden alır. Eklenti temizliği sistem seviyesinde yapılabilir. İstek bağlamı her örneğin AsyncLocalStorage deposunda tutulur. ULID üreticisi schema ile paylaşılır.

## Sonuçlar

Kurulumlar ve eşzamanlı istekler kayıt ve bağlam paylaşmaz. HTTP 5xx ayrıntıları genelleştirilir. Doğrulama yanıtı belgelenmiş alanları taşır.
