# ADR 0518 — HTML tabanlı PDF yerleşim kaydı

Durum: Kabul edildi

## Bağlam

Sunucu belge işlerini ve özel dosyaları yönetir. Tasarlanmış belgenin kalıbı ve HTML üretimi eklentiye aittir.

## Karar

`pdfLayouts` yerleşimi bir vld tanım şeması, yerel varlık planı ve HTML üretim işlevi ile kaydeder. Plan en fazla 400 yayım görseli kimliği taşıyabilir. Sunucuya logo ve doğrulama adresi gereksinimi bildirilir. HTML üreticisine izinli WFX kapsamı, doğrulanmış varlık okuyucuları, QR kodlayıcı ve yetkili PDF öğesi çağrısı verilir.

## Sonuçlar

Yerleşim eklentisi HTTP, dosya sistemi veya veritabanı yetkisi gerektirmez. Sunucu etkin kaydı ve şablon sürümünü seçer, varlıkları doğrular ve PDF taşımasını çağırır.
