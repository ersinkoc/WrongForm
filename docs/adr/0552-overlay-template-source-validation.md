# ADR 0552 — Şablon tanımını PDF kaynağıyla doğrula

Durum: Kabul edildi

## Bağlam

Bir şablon kendi içinde geçerli olsa da farklı ölçülü bir sayfaya veya yazılamayan PDF alanlarına işaret edebilir.

## Karar

Yerleşim sağlayıcısı kaynak baytlarını değişiklik yapmadan okur. Sayfa geometrisini çıktı üretimindeki ölçülerle karşılaştırır. AcroForm adı, yazılabilirlik ve bağ türü kaynakta karşılık bulur. Sunucu denetime yalnız izinli, temiz ve özeti eşleşen baytları verir. İptal ve sağlayıcı kaydının geçerliliği denetimin sınırlarında kontrol edilir.

## Sonuçlar

Yayımlama, tanımı kaynağa göre doğrulayabilir. Yanıt değerlerine bağlı seçim ve uzunluk denetimleri belge üretiminde uygulanır.
