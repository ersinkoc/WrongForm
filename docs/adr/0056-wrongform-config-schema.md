# 0056 — WrongForm başlangıç konfigürasyonu

Durum: Kabul edildi

## Bağlam

Kernel açılmadan önce aynı şema dosya ve ortam değeri kaynaklarının birleşik sonucunu doğrular. Kimlik, veritabanı ve HTTP kabuğu doğrulanmış ayarlara bağlıdır.

## Karar

Zorunlu adresleri ve 32 bayt Base64 anahtarı vld ile doğrula. İşletim modu, havuz boyutu, eklenti listesi ve güvenlik seçeneklerinin Faz 1 varsayılanlarını şemada tut. Hata çıktısında ayar yollarının kullanılmasını sağla.

## Sonuçlar

İki kaynaktan gelen ayarlar aynı sözleşmeye uyar. Bağlantı parolaları ve anahtar değeri hata nesnesine taşınmaz.
