# ADR 0482 — Otomatik belgede ilk baskı yerleşimi

Durum: Kabul edildi

## Bağlam

Belge işçisi, kayıtlı yanıtı PDF sağlayıcısının kabul ettiği statik HTML ve sayfa ayarlarına dönüştürür. Özel tiplerin printer'ları ayrı faz göreviyle eklenir.

## Karar

İlk otomatik yerleşim yayın sırasını, 12 kolonlu alan yerleşimini, bölüm başlıklarını ve kayıtlı tekrar satırlarını React ile oluşturur. Görünmeyen, pasif, ziyaret edilmemiş, baskıda gizlenen ve hassas alanlar atlanır. Kaydedilmiş alan değerleri ve güncel engine hesaplamaları kullanılır. Seçimlerde varsa yayın etiketi, diğer değerlerde metin kullanılır. Gönderi dili, sayfa ayarları ve kaynak oluşturma zamanı taşınır.

Metin ve değerler React'in metin kaçışından geçer. Sunucu, yalnız DOM bağımlılığı olmayan `@wrongform/renderer/print` girişini kullanır. HTML tek başına yeterlidir ve varlık isteği içermez. Özel printer ve görsel gömme kapsamı P4-T03 altında sürer.

## Sonuçlar

PDF taşıması, ayrı bir tasarım şablonu seçilmeden yanıtın mevcut yapısını basılabilir çıktı olarak alabilir.
