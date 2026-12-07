# ADR 0586 — Kayıtlı AI değerlendirme komutu

Durum: Kabul edildi

## Bağlam

Form oluşturma değerlendirmesi Faz 2'de programlanmış vaka ve CI artefaktı üretiyor. Faz 5 koşucusu aynı doğrulayıcıyı özellik seçimi ve okunabilir raporla açmalı.

## Karar

`pnpm ai-eval --feature builder.generate`, mevcut builder değerlendirmesinin kayıtlı kipini çalıştırır. Sağlayıcı yapılandırma değişkenleri alt süreçten çıkarılır. Üretilen JSON sürümü doğrulanır ve aynı puanlardan Markdown raporu yazılır.

## Sonuçlar

Geliştirici 30 kayıtlı senaryonun sonuçlarını aynı komuttan alır. Mevcut referans sağlayıcı değerlendirmesi ayrı komutunda kullanılabilir.
