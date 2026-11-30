# 0017 — Gezinme ve gönderim

Durum: Kabul edildi

## Bağlam

Etkileşimli form gezinme geçmişi taşır. Sunucu, gönderim için geçerli sayfa rotasını kendisi kurmalıdır.

## Karar

İki çalışma modu da aynı gezinme kurallarını kullanır. Etkileşimli mod ziyaretleri tutar ve eksik sayfaları bildirir. Gönderim modu rotayı güncel değerler üzerinden yeniden oynatır. Şema ve sağlayıcı doğrulamasından geçen etkin alanlar, geçerli rota üzerinden toplanır.

## Sonuçlar

Gizli, devre dışı ve rota dışında kalan alanlar ham taslakta bulunabilir. Bunlar gönderim çıktısına girmez.
