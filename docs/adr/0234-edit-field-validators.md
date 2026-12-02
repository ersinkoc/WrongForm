# 0234 — Alanın doğrulama kurallarını düzenle

Durum: Kabul edildi

## Bağlam

Form kuran kişi uzunluk, sayısal sınır veya desen kuralını taslak işlemi yazmadan alan ayarlarından ekleyebilmeli.

## Karar

- Cevap alanının Doğrulama sekmesi, etkin yerel doğrulayıcıları alan tipiyle uyumlu olduğunda listeler. Parametre denetimleri katalog şemasından gelir, kayıt öncesi runtime'ın vld şeması kullanılır.
- Ekleme, düzenleme ve kaldırma bir geçmiş adımı üretir. Özel hata mesajı form dilinde düzenlenir. Var olan koşul ve diğer dil mesajları saklanır.
- İfade parametreli veya etkin katkısı bulunmayan kural listede görünür ve kaldırılabilir. İfade parametreleri bu sürümde düzenleme dialogunda açılmaz.
- Dialog açıkken doğrulama listesi başka bir editörden değişirse eski düzenleme güncel listeye yazılmaz. Sunucu da eski doğrulama listesine dayanan işlemi `revision_changed` ile reddeder.

## Sonuçlar

Önizleme ve yayın denetimi normal doğrulama listesi sözleşmesini kullanır.
