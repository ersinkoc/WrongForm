# ADR 0678 — Yerel builder değerlendirmesini kesintiden sonra sürdür

Durum: Kabul edildi

## Bağlam

Form üretimi ve düzenleme değerlendirmesi yerel modelden altmış öneri ister. Tek süreç kesildiğinde önceki geçerli ve reddedilen öneriler tekrar çalışır.

## Karar

Yerel `builder.generate --resume`, tamamlanmış üretim ve düzenleme puanlarını aynı rapor yolundan yükler. Model, sentetik vakalar, istemler, doğrulayıcı ve Ollama araç taşıması eşleşir. Modelin kullanılamadığı veya sonucu tamamlayamadığı vakalar tekrar çalışır.

## Sonuçlar

Ara dosyada yalnız vaka kimliği, deneme sayısı, sonuç ve sentetik özellik karşılaştırmaları bulunur. Üretilen form, araç girdisi ve modelin serbest metni saklanmaz.
