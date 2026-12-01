# 0186 — Tek seçim alanı ve seçenek düzenleme

Durum: Kabul edildi

## Bağlam

`core-fields/radio` birden fazla görünür seçenek arasından tek cevap alır. Form sahibi seçenekleri JSON düzenlemesine girmeden hazırlayabilmelidir.

## Karar

- İlk tek seçim alanı statik seçenekleri ortak Option şemasıyla, erişilebilir Radix RadioGroup ile gösterir. Seçenek değerleri benzersiz ve doludur. Kayıt seçilen değeri saklar.
- Ayarlar, varsayılan dilde görünen etiketi düzenler ve seçenek ekleyip kaldırır. Var olan anahtarlar, diğer dil etiketleri ve mevcut seçenek ayrıntıları korunur. Yeni anahtar otomatik üretilir.
- Seçenekler ve kolon sayısı mevcut alan ayarları işlemiyle kaydolur. Dar görünüm seçenekleri tek sütuna alır.

## Sonuçlar

Form sahibi tek seçim alanını paletten ekleyip önizlemede klavyeyle deneyebilir. Dinamik kaynaklar ve diğer seçim denetimleri sonraki katalog işlerinde kalır.
