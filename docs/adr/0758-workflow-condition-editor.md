# ADR 0758 — Akış geçiş koşulu editörü

Durum: Kabul edildi

## Bağlam

Akış bağlantısının koşulu WFX olarak kaydediliyor. Form tasarımcısındaki ifade ve görsel koşul editörleri bu alan için de kullanılabilir.

## Karar

Akış kataloğu yayımlanan formdan, ilk yayından önce taslaktan, görsel koşula elverişli alanları ve etkin WFX başvurularını döndürür. Editör koşulu aynı WFX dizesi olarak kaydeder. Basit koşullar görsel olarak oluşturulur ve karmaşık ifadeler WFX alanında düzenlenir.

## Sonuçlar

Yayın denetimi mevcut form ve eklenti kapsamını kullanır. Önceden kaydedilmiş koşullar aynı şekilde yüklenir.
