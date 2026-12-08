# ADR 0919 — Hassas formların ziyaretçi taslaklarını şifrele

Durum: Kabul edildi

## Bağlam

Hassas değerler gönderimde şifrelenir. Formu sonra tamamlamak için kaydedilen yanıtlar taslak tablosundan da korunmalıdır.

## Karar

Hassas alanı bulunan yayının taslak değer nesnesinin tamamı kuruluşun etkin veri anahtarıyla şifrelenir. Zarf, amaç, kuruluş, katılımcı oturumu, form yayını ve anahtar sürümüyle doğrulanır. Açık değer sütunu boş nesne taşır. Oturum kanıtı veya devam bağlantısı doğrulandıktan sonra yalnız o taslak açılır.

## Sonuçlar

Eski taslaklar mevcut süreleri içinde açılır ve ilk kayıtta yeni biçime geçer. Taslak silme ve süre kuralları aynı veriyi aynı kapsamda işler. PostgreSQL döküm testi yeni taslak metninin açık biçimde yer almadığını doğrular. Şifreli taslak yazıldıktan sonra katılımcı trafiğini yalnız bu biçimi okuyabilen API süreçleri alır.
