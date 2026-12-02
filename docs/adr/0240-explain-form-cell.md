# 0240 — Form hücresinin sonucunu açıkla

Durum: Kabul edildi

## Bağlam

Önizlemede bir kuralın etkisini anlamak için etkin hücre sonucu, ilişkili değerler ve çalıştırılan alt ifadeler gerekir.

## Karar

- `engine.explain(address)` etkin hücrenin şema yolunu, kaynağını, güncel sonucunu, tanılamalarını ve canlı bağımlılık adreslerini döndürür. Etkin olmayan adres bulunamaz.
- WFX yeniden değerlendirilirken aynı yorumlayıcı kullanılır. Alt ifade ağacında çalıştırma sayısı ve son sonuç görünür. Kısa devre olan dalların sayısı sıfırdır. İfade sonucu ile ebeveynden etkilenen hücre sonucu ayrı gösterilir.
- Önbelleğe alınmış varsayılan ve seçenek filtre şablonlarında saklanan hücre sonucu gösterilir. Bu şablonlar tek bir güncel kapsamla yeniden yorumlanmaz.
- İz açıklama çağrısında üretilir. Normal değerlendirme, ziyaret, yanıt ve bütçe durumu değişmez.

## Sonuçlar

Düzenleyici görünürlük ve kural sonuçlarını kalıcı form verisine dokunmadan inceleyebilir.
