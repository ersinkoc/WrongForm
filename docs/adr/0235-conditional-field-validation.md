# 0235 — Doğrulama kuralı koşulu

Durum: Kabul edildi

## Bağlam

Bazı kontroller önceki cevaplara göre çalıştırılır. Böyle bir kuralın hangi durumda geçerli olduğu doğrulama panelinden düzenlenebilmelidir.

## Karar

- Kural ayarındaki isteğe bağlı Koşul alanı, var olan `ValidationRef.when` sözleşmesini kullanır. Boş bırakıldığında doğrulayıcı kendi olağan kapsamındaki her cevap için uygulanır.
- Kullanıcı alan ve karşılaştırma seçerek görsel koşul kurabilir veya WFX ifadesi düzenleyebilir. Mevcut görsel koşul denetimi ve WFX başvuru menüsü kullanılır.
- Koşul aynı kural kaydına ve geri alma adımına dahildir. Değişen koşul ilgili kuralın motor kapsamı ve boolean sonucu ile denetlenir. Başka kurallardaki mevcut hatalar bu düzenlemeyi engellemez.

## Sonuçlar

Yerel önizleme ve yayın denetimi var olan koşullu doğrulama davranışını paylaşır.
