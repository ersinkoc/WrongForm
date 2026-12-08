# ADR 0814 — Hassas yanıt düzenleyicisinin erişimi

Durum: Kabul edildi

## Bağlam

Yanıt düzenleyicisi yayının form mantığını mevcut yanıtla çalıştırır. Bu nedenle düzenleme ve alan seçenekleri de hassas değer erişimi sayılır.

## Karar

Özgün yayında herhangi bir hassas alan bulunduğunda yönetim değer düzenleyicisi, alan seçenekleri ve ekip görevi üzerinden değer düzenleme için mevcut izinlere ek olarak `submissions:read_sensitive` gerekir. Güncel izin yazma işleminde de yeniden denetlenir. Hassas bağlama erişim değer içermeyen denetim kaydı üretir.

Korumalı saklama satırları düzenleme desteği etkinleşene kadar değer yazmayı reddeder. Yanıt durumu, atama ve etiket düzenlemeleri mevcut metadata akışını kullanır.

## Sonuçlar

Yönetim ekranı hassas okuma izni olmayan üyelere yalnız erişebildikleri yanıt ve ayar panellerini sunar.
