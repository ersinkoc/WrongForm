# 0060 — Radix seçim kontrolleri

Durum: Kabul edildi

## Bağlam

UI paketi form ile uyumlu seçim, boolean ve sayısal aralık kontrollerine ihtiyaç duyar. Tenant önizlemeleri ayrı tema ve yön kapsamlarına sahip olabilir.

## Karar

Radix seçim ve form primitive'lerini tipli sarmalayıcılarla yayımla. Select ve RadioGroup seçenekleri erişilebilir metin, sabit değer ve devre dışı durumunu taşır. Yön için DirectionProvider açılır. Select içeriği tema kapsamında render edilir. Tüketici kırpılan yerleşimlerde temalı portal kapsayıcısı sağlayabilir.

## Sonuçlar

Radix klavye, odak ve form eşitlemesini sağlar. CSS Modules görünümleri ortak tenant token'larını kullanır.
