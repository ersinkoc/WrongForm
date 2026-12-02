# 0236 — Doğrulama sınırını cevaplardan hesapla

Durum: Kabul edildi

## Bağlam

Metin uzunluğu ve sayısal sınır, başka bir alanın cevabından türetilebilmelidir. Kural düzenleyicisi bu parametreyi hem sabit değer hem formül olarak sunar.

## Karar

- Yerel doğrulayıcı katkısı isteğe bağlı `expressions` ile parametrelerin WFX sonuç tiplerini bildirir. Motor ve yayın denetimi bilinen sonuç tipini doğrular. Çalışma anında sonuç yine parametre Vld şemasından geçer.
- Standart dört sayısal sınır kuralının tek parametresi için düzenleyici `Cevaplardan hesapla` anahtarı ve WFX başvuru menüsü sunar. İfade mevcut `{ "$expr": "..." }` biçiminde, kuralın aynı geçmiş adımında kaydedilir.
- Sabit desen kuralı metin değerini kullanmaya devam eder. Başka eklentilerde mevcut ifade parametreleri bildirim bulunmasa da eski çalışma davranışını korur.

## Sonuçlar

Önizlemede bir cevap değişince kuralın sınırı yeni değerle hesaplanır. Form taslağının wire şeması değişmez.
