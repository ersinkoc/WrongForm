# 0229 — Formda tekrarlanan grup

Durum: Kabul edildi

## Bağlam

Katılımcı veya kalem listeleri, her satırı aynı alanlarla doldurmayı ve yanıtı dizi olarak toplamayı gerektirir.

## Karar

- `core-fields/repeat` paletinden Tekrarlanan grup eklenir. Ayrı bir cevap anahtarı üretir. Seçili grubun içine alanlar paletten eklenir veya sürüklenir.
- Alan seçenekleri kart veya tablo düzenini, en az ve en çok satırı, ekleme ve satır etiketlerini, isteğe bağlı WFX satır sayısını düzenler. İfade alanında ortak başvuru menüsü kullanılır. Satır sayısı boşsa ekleme ve kaldırma düğmeleri mevcut sınırları kullanır. İfadeyle belirlenen grupta bu düğmeler görünmez.
- Satır etiketi satır kapsamını kullanır. Ekleme düğmesinin etiketi grubun dış kapsamını kullanır.
- Yeni grup 0–50 satır ve kart görünümüyle başlar. Tasarım bir örnek satır çizer. Yayına hazır şema ve önizleme aynı motor sınırlarını kullanır.

## Sonuçlar

Yanıtlar grubun veri anahtarında bir dizi, her satırın cevapları dizide bir nesne olur. Var olan bölüm alanları kendi kayıt yollarını korur.
