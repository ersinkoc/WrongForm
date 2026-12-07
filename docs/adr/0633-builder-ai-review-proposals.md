# ADR 0633 — Form incelemesini kayıtlı taslakla sınırla

Durum: Kabul edildi

## Bağlam

Formun AI değerlendirmesi birden çok öneri üretebilir. Dönüşteki düzenlemelerin yayımlama ve erişim davranışını değiştirmemesi gerekir.

## Karar

İstek kayıtlı form revizyonu ve etkin form diliyle bağlanır. Kuruluş AI ve çalışma alanı düzenleme yetkileri gerekir. Model en çok 20 kategorili öneri döndürür. Sunucu geçerli alanlarda yalnız etiket veya açıklama metni için işlem üretir. Metin yer tutucuları ve bağlantı hedefleri korunur. Diğer öneriler bilgilendirme olarak kalabilir.

## Sonuçlar

İnceleme taslağa yazmadan yanıtlanır. Tek değişikliğin uygulanması ayrı kullanıcı eylemi olur ve normal taslak geçmişine girer.
