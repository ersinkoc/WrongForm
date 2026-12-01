# 0161 — Form düzenleme çalışma alanı

Durum: Kabul edildi

## Bağlam

İlk düzenleyici kaydediyor ve alan ekliyor. Mobilde araçlar ve ayarlar içeriğin etrafına yığılıyor. Kullanıcı düzenlediği formu aynı ekranda deneyebilmeli.

## Karar

- Üst çubuk tasarım ve önizleme arasında Radix sekmeleriyle geçer. Önizleme ortak renderer ile doldurulabilir. Girilen deneme değerleri tarayıcı belleğinde tutulur ve taslak işlemi üretmez. Genişlik seçenekleri 390, 768 ve doğal genişliktir.
- Masaüstünde palet ve form yapısı solda, form tuvali ortada ve seçilen alanın ayarları sağdadır. Kartın tamamı işaretçiyle seçilebilir. Erişilebilir seçim düğmesi klavye karşılığını sağlar.
- Dar ekranda tuval önceliklidir. Alan paleti ve ayarlar tek Radix dialog yüzeyini kullanır. Kapatma odağı açan denetime döndürür.
- Etiket, yer tutucu, koşulsuz zorunluluk, alan genişliği ve yeni sayfa mevcut store işlemleriyle kaydedilir. İlk ek sayfa formu aynı transaction'da sihirbaz kipine geçirir. Koşullu zorunluluk ifadeleri mevcut kural editörü kapsamındadır. Tasarım görünümünde metin denetimlerinin dışında klavye kısayolları geri alma ve yinelemeyi çalıştırır.

## Sonuçlar

Alan ekleme, düzenleme ve deneme aynı çalışma alanında yapılır. Masaüstü ve mobil akışları aynı taslağı ve kayıt durumunu kullanır.
