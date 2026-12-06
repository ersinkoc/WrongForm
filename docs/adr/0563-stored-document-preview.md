# ADR 0563 — Kayıtlı PDF’nin özel önizlemesi

Durum: Kabul edildi

## Bağlam

Yanıt çekmecesinde kullanıcının arşivdeki PDF’yi indirmeden incelemesi gerekiyor.

## Karar

Belge okuma ucu, geçerli çalışma alanı ve yanıt izinleriyle iptal edilmemiş PDF’nin özel dosyasını bulur. Saklanan boyut ve SHA-256 doğrulanır. En çok 20 MiB kaynak, etkin PDF sağlayıcısının mevcut 96 DPI raster işine gider. Sonuçta sağlayıcının sayfa ve görüntü sınırları kullanılır. Görüntüler önbelleksiz yanıtla yalnız yetkili kullanıcıya döner. İzin ve iptal durumu yanıt dönmeden tekrar denetlenir.

## Sonuçlar

Çekmece sayfaları gezilebilen bir önizleme açar. İndirme ve arşiv kayıtları yerinde kalır. Önizleme yeni PDF üretmez ve depolama kaydı yazmaz.
