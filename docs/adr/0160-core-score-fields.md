# 0160 — Derecelendirme ve puan ölçeği alanları

Durum: Kabul edildi

## Bağlam

Derecelendirme ve puan ölçeği form yanıtlarında tam sayı saklar. Düzenleyici kullanıcısı ölçeği ve uç etiketlerini seçebilir.

## Karar

- `rating` 1'den başlayıp ayarlanan üst sınıra kadar puan alır. Üst sınır 3–10 arasındadır ve varsayılan 5'tir. İkon seçimi yıldız, kalp veya sayıdır.
- `scale` iki uç dahil güvenli tam sayıları kabul eder. Varsayılan aralık 0–10'dur. Uç etiketleri form dilinde çeviri metni olabilir.
- Derecelendirme ve en fazla 21 puan içeren ölçekler klavyeli Radix seçim grubu kullanır. Daha geniş aralık standart sayı denetimiyle girilir. Boş değer `null`, seçilmiş sıfır sayıdır.

## Sonuçlar

Her iki tipte yerel doğrulama, form motoru ve dışa aktarım aynı puan değerini kullanır.

Eklenti conformance ortamı, Radix seçim grubunun form ilişkilendirmesini sınamak için JSDOM'un `HTMLFormElement` tanımını bileşenin yaşam döngüsü boyunca sunar.
