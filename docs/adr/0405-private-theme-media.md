# ADR 0405 — Özel tema görselleri

Durum: Kabul edildi

## Bağlam

Tema logosu ve arka planı, formun görünümünün parçasıdır. Form alanı dosyaları ve çalışma alanındaki diğer görseller ayrı izinlere tabidir.

## Karar

Tema yönetimi PNG, JPEG ve WebP görsellerini mevcut içerik doğrulaması, metadata temizliği ve dosya taramasıyla aynı yoldan işler. Görsel `files.owner_type='theme'`, `owner_id` tema kimliği ile özel depoya yazılır. Bir tema, yalnız kendisine ait temiz görselleri logo veya arka plan olarak seçebilir.

Dolduran oturumu mevcut imzalı medya yolundan kendi formuna atanmış temanın seçili dosyalarına erişir. Runtime dosyaları tarayıcı tuvaline çizer. Tema CSS'i rastgele ağ adresi taşımaz.

## Sonuçlar

Tema görselleri tenant ve tema kapsamındadır. Yüklenen ama seçilmeyen dosyalar özel kalır. Arşivlenmiş tema kullanıldığı formlara sunulmaya devam eder.
