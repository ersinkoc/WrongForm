# ADR 0623 — Kaydedilmiş forma çeviri önerisi
Durum: Kabul edildi

## Bağlam

Çeviri modeli sadece kaynak metinleri alır. Editör öneriyi güncel form ve etkin hedef dillerle ilişkilendirmelidir.

## Karar

Form editörü `rev`, `targetLocales` ve isteğe bağlı kaynak kimlikleriyle çeviri ister. Sunucu kuruluş AI iznini, çalışma alanı düzenleme iznini, geçerli dilleri ve taslak revizyonunu doğrular. Dil çağrıları arasında ve yanıt öncesinde güncel taslak okunur. Yanıt yalnız doğrulanmış çeviri satırları içerir.

## Sonuçlar

Model form işlemi yazmaz. Kullanıcı geçerli revizyona bağlı öneriyi inceleyip taslak altyapısıyla uygulayabilir.
