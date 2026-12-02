# 0193 — Saat diliminden bağımsız tarih takvimi

Durum: Kabul edildi

## Bağlam

Tarih, saat veya UTC anı belirtmeden seçilir. Kairos 1.1.0 UTC örneklerinin gün numarası ve gün ekleme sonucu yerel saat diliminden etkileniyor. Örneğin Los Angeles'ta `2026-03-01` cumartesi olarak okunuyor. Kairos 1.2.0 bu UTC aritmetiğini düzeltiyor ve ESM tarayıcı girişini sağlıyor.

## Karar

- Kairos 1.2.0 ile `0001-01-01` ile `9999-12-31` arasında Gregoryen `YYYY-MM-DD` günü saklanır. Dil biçimlendirmesi UTC ve Gregoryen takvimini kullanır.
- 1.2.0 `TimezoneManager.getOffset()` UTC'nin doğusundaki saat dilimleri için pozitif dakika döndürür. Tarih alanı UTC gün işlemiyle bu farkı değere taşımaz.
- Radix Popover içinde pazartesi başlayan takvim bulunur. Oklar, Home ve End günler arasında, PageUp ve PageDown aylar arasında, Shift ile birlikte yıllar arasında hareket eder. Yıl doğrudan yazılabilir. Escape açıcı denetime döner.
- Hafta sonu sınırı işaretlemeyi ve gönderimi engeller. İsteğe bağlı tarih temizlenebilir. Dinamik tarih sınırı ifadeleri sonraki alan aşamasına kalır.
- Tarayıcının `Intl` API'sinde geçersiz olan özel form dilleri takvim ve çoklu seçim özeti için İngilizce biçimlendirilir. Form etiketleri aynı dil kaydından gelir.

## Sonuçlar

Tarayıcıdaki takvim ile eklentinin doğrulayıcısı aynı günlük değeri kullanır.
