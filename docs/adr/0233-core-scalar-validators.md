# 0233 — Standart metin ve sayı doğrulayıcıları

Durum: Kabul edildi

## Bağlam

Alan tipinin kendi seçeneklerinden bağımsız, koşula bağlanabilen doğrulama kuralları gerekir.

## Karar

- `core-validators`, `min-length` ve `max-length` için `length`, `min` ve `max` için `limit` parametresini kullanır. Uzunluk Unicode kod noktasıyla sayılır. Sayısal sınırlar dahildir.
- `pattern` parametresi sabit `pattern` metnidir. Motorun sınırlandırılmış eşleştiricisi kullanılır ve hatalı desen denetimden geçmez.
- Üç tür de mevcut `ValidationRef` koşullarını, isteğe bağlı özel mesajı ve motorun boş, gizli ve devre dışı cevap kurallarını kullanır.
- Eklenti standart dağıtıma ve yeni kuruluşun etkin doğrulayıcılarına eklenir. Önizleme ve sunucu aynı katkıyı çalıştırır.

## Sonuçlar

Yayın kilidi kullanılan doğrulayıcı eklentisini içerir. Denetim hataları formun Türkçe veya İngilizce dilinde gösterilir.
