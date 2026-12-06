# ADR 0561 — Yanıt belgesi üretim yeteneğini varsayılan türden belirle

Durum: Kabul edildi

## Bağlam

Yanıt ekranındaki üretim düğmesi, yanıtın yayımlandığı form sürümünün varsayılan şablonuna göre çalışmalı.

## Karar

Liste ucu, form sürümünün varsayılan şablonunu ve etkin katkıyı inceler. Yerleşim türü ikili sağlayıcısıyla, otomatik ve tasarlanmış türler HTML sağlayıcısıyla çalışır. Mevcut yanıt, belge, çalışma alanı ve depolama izinleri uygulanır.

## Sonuçlar

Ekran yalnız üretilebilen varsayılan tür için eylem sunar. Sağlayıcı değişikliği sonraki liste isteğine yansır.
