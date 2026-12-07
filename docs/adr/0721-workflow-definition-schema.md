# ADR 0721 — Sürümlü workflow tanımının ilk sözleşmesi

Durum: Kabul edildi

## Bağlam

Tasarımcı ve çalışma zamanı aynı akış tanımını ayrıştırmalıdır. Eklenti ayarları adım ve tetikleyici kataloglarıyla sonradan doğrulanır.

## Karar

Saf workflow paketi sürüm 1 için VLD sözleşmesini sunar. Adım kimlikleri `st_` ve kısa tanımlayıcıdan oluşur. Sonraki adım veya `$end`, sonuç türü ve yerleşim biçimi doğrulanır. Eklenti ayarları kalıcı JSON taşıyabilir.

## Sonuçlar

Şekil doğrulaması henüz tamamlanmamış akış taslağının taşınmasına izin verir. Referans, dal, sonuç, döngü ve etkin eklenti denetimleri yayın doğrulayıcısında yapılır. Aynı sözleşme Node ve Chromium’da çalışır.
