# 0089 — Platform plan ve tenant revizyonları

Durum: Kabul edildi

## Bağlam

Platform yöneticileri aynı planı veya tenant'ı eşzamanlı düzenleyebilir. Güncelleme, kullanıcının gördüğü sürümü korumalı ve event ancak değişiklikle birlikte kalıcı olmalıdır.

## Karar

Postgres plan ve tenant revizyonlarını her satır güncellemesinde artırır. Ayrıntı uçları kaynak türü, kimliği ve revizyonundan güçlü ETag üretir. PATCH, satır kilidinden sonra tekil `If-Match` değerini karşılaştırır. Aynı değerleri göndermek satırı ve etiketi korur.

Tenant askıya alınınca tenant izinleri kapanır. Platform kimliği ve global oturum yönetimi erişilebilir kalır. Güncelleme ve outbox olayı birlikte commit edilir.

## Sonuçlar

Eski sürümle yapılan yazım `conflict.stale` döner. İşlem geri alındığında revizyon da geri döner.

[RFC 9110 If-Match](https://www.rfc-editor.org/rfc/rfc9110.html#section-13.1.1)
