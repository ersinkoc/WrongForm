# ADR 0973 — Özel veritabanının tek kuruluş sahibi

Durum: Kabul edildi

## Bağlam

İki farklı hedef adı aynı fiziksel veritabanına işaret edebilir. Birincilde hedef adının tekil olması, veritabanının kendisini bir kuruluşa ayırmaya yetmez.

## Karar

`core.dedicated_database_owner` fiziksel veritabanında en fazla bir kuruluş kimliği ve hedef adı taşır. İlk kurulumda tablo boştur. Platform rolü kayda ulaşır. `wrongform_app` için tablo izni verilmez, ayrıca kuruluş RLS ilkesi korunur.

## Sonuçlar

Hedef hazırlama ve taşıma aracı veritabanındaki sahipliği denetleyebilir. Birincildeki yönlendirme kaydı kararın yetkili kaynağı olarak kalır.
