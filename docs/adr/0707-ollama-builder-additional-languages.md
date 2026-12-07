# ADR 0707 — Ek form dillerini metinlerden önce uygula

Durum: Kabul edildi

## Bağlam

Model iki dilde etiket önerdiği halde ikinci dili form ayarlarında etkinleştirmeyi atlayabildi.

## Karar

Boş formun yapılandırılmış önerisi ek dil kodlarını ayrı bir alanla alır. Sağlayıcı açıkça istenen ek dilleri başlık ve alan işlemlerinden önce `form.locale.add` işlemlerine dönüştürür.

## Sonuçlar

Dil kodları, varsayılan dil ve taslak olağan doğrulamadan ve kullanıcı incelemesinden geçer.
