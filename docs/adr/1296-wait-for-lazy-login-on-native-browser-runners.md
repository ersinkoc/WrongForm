# ADR 1296 — Giriş modülünün yüklenmesini bekle

Durum: Kabul edildi

## Bağlam

iOS koşucusunda örnek formu hazırlayan Chromium, giriş sayfasının yüklenme durumunu gösterirken Playwright'ın beş saniyelik görünürlük denetimi doldu. Koşu SafariDriver oturumuna ulaşmadı.

## Karar

Kuruluş giriş ve düzenleyici provasındaki Playwright doğrulamaları, aynı provanın tarayıcı işlemleri için kullandığı yirmi saniyelik sınırı kullanır.

## Sonuçlar

Giriş alanı, kuruluş onayı, düzenleyici ve iframe denetimleri korunur. iOS Safari koşusu katılımcı kabul ölçütlerini karşılamayı sürdürür.
