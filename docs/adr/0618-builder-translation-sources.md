# ADR 0618 — Form çevirisinin kaynak metinleri
Durum: Kabul edildi

## Bağlam

Formun metinleri şema, sayfalar ve eklenti özellikleri arasında bulunur. Aynı alan görünürde metin olan değerler ve çalıştırılan ifadeler içerebilir.

## Karar

Şemanın yerelleştirme denetimi ve çeviri taraması ortak metin gezintisini kullanır. Eklenti özelliklerinde yalnız etkin tip ve sürüm için katalogda belirtilen yerelleştirilmiş metinler ve statik seçenek etiketleri ile açıklamaları seçilir. Varsayılan dilde boş metin üretilmez. Her öğe şema yolundan üretilen kimliği, kaynak metni ve mevcut hedef dil değerlerini taşır. İlk sürümde formun dışında saklanan bildirim şablonları bu taramaya girmez.

## Sonuçlar

Model istekleri ve inceleme satırları aynı taslağın aynı yoluna bağlanabilir. Mevcut şema doğrulama kodları ve yolları korunur.
